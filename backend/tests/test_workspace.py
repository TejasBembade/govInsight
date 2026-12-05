"""CSV workspace contracts, using private temporary storage and no live AI calls."""
import csv
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.auth import limiter
from app.config import ROOT, settings
from app.database import Base, get_db
from app.main import app
from app.models import Dataset, FinancialRecord, Scheme, Submission


@pytest.fixture
def workspace_client(tmp_path, monkeypatch):
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine, expire_on_commit=False)()
    for name, category in [('MGNREGA', 'Rural development'), ('PMAY', 'Housing'), ('Jal Jeevan Mission', 'Water')]:
        db.add(Scheme(name=name, category=category))
    db.commit()
    monkeypatch.setattr(type(settings), 'data_dir', property(lambda _: tmp_path))
    monkeypatch.setattr(settings, 'gemini_api_key', '')
    def unexpected_external_request(*args, **kwargs):
        raise AssertionError('Workspace tests must not make live provider requests.')
    monkeypatch.setattr('app.services.ai.provider.httpx.post', unexpected_external_request)
    old_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = lambda: db
    limiter.requests.clear()
    # Do not enter the production lifespan or initialize the user's configured database.
    client = TestClient(app)
    yield client, db
    client.close()
    app.dependency_overrides.clear()
    app.dependency_overrides.update(old_overrides)
    limiter.requests.clear()
    db.close()
    engine.dispose()


def upload_csv(client, text, filename='private.csv'):
    response = client.post('/api/workspace/uploads', files={'file': (filename, text.encode('utf-8'), 'text/csv')})
    assert response.status_code in (200, 201), response.text
    data = response.json()
    assert data['id'].startswith('submission:') and data['tracking_token']
    return data


def selection(upload):
    return {'dataset_id': upload['id'], 'tracking_token': upload['tracking_token']}


def expected_sum(filename, column, multiplier):
    with (ROOT / 'data/samples' / filename).open() as handle:
        rows = csv.DictReader(handle)
        return float(sum((Decimal(row[column].replace(',', '').replace('₹', '').strip()) * multiplier for row in rows), Decimal(0)))


def test_three_built_in_examples_are_one_click_reviewable(workspace_client):
    client, db = workspace_client
    response = client.get('/api/workspace/catalog')
    assert response.status_code == 200, response.text
    catalog = response.json()
    assert {item['id'] for item in catalog} == {'sample:mgnrega', 'sample:pmay', 'sample:jjm'}
    assert all(item['is_demo'] and item['row_count'] == 12 for item in catalog)
    for item in catalog:
        review = client.post('/api/workspace/review', json={'dataset_id': item['id']})
        assert review.status_code == 200, review.text
        data = review.json()
        assert data['dataset']['id'] == item['id']
        assert data['dataset']['row_count'] == 12
        assert data['dataset']['column_count'] >= 5
        assert 0 < len(data['preview']) <= 8
        assert data['summary'] and data['suggestions']
    assert db.query(Submission).count() == 0
    assert db.query(Dataset).count() == 0


@pytest.mark.parametrize('filename,mime', [('private.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), ('private.pdf', 'application/pdf'), ('private.txt', 'text/plain')])
def test_workspace_only_accepts_csv_files(workspace_client, filename, mime):
    client, db = workspace_client
    response = client.post('/api/workspace/uploads', files={'file': (filename, b'Name,Value\nA,1\n', mime)})
    assert response.status_code == 422
    assert db.query(Submission).count() == 0


def test_generic_csv_needs_no_financial_dimensions_or_source_form(workspace_client):
    client, db = workspace_client
    uploaded = upload_csv(client, 'Product,Units,Score\nA,10,8\nB,20,\nA,5,6\n')
    review = uploaded.get('review') or client.post('/api/workspace/review', json=selection(uploaded)).json()
    assert review['dataset']['row_count'] == 3
    assert review['dataset']['column_count'] == 3
    assert review['quality']['missing_cells'] == 1
    assert review['preview'][1]['Score'] in ('', None)
    columns = {c['name']: c for c in review['columns']}
    assert columns['Units']['type'] == 'number'
    assert columns['Units']['sum'] == 35
    assert columns['Score']['count'] == 2
    assert columns['Score']['mean'] == 7
    assert columns['Score']['missing'] == 1
    assert review['financial'] is None
    assert db.query(Submission).count() == 1
    assert db.query(Dataset).count() == 0
    assert db.query(FinancialRecord).count() == 0
    assert len(client.get('/api/workspace/catalog').json()) == 3


@pytest.mark.parametrize('endpoint', ['review', 'overview', 'suggestions'])
def test_private_upload_requires_its_tracking_token(workspace_client, endpoint):
    client, _ = workspace_client
    one = upload_csv(client, 'City,Visitors\nPune,123\n', 'private_one.csv')
    two = upload_csv(client, 'City,Visitors\nDelhi,456\n', 'private_two.csv')
    assert client.post(f'/api/workspace/{endpoint}', json={'dataset_id': one['id']}).status_code == 403
    assert client.post(f'/api/workspace/{endpoint}', json={'dataset_id': one['id'], 'tracking_token': two['tracking_token']}).status_code == 403
    response = client.post(f'/api/workspace/{endpoint}', json=selection(one))
    assert response.status_code == 200, response.text


def test_dataset_references_cannot_choose_server_paths(workspace_client):
    client, _ = workspace_client
    for dataset_id in ['../../.env', 'sample:../../.env', 'submission:../../.env', 'sample:missing', 'all-examples']:
        response = client.post('/api/workspace/review', json={'dataset_id': dataset_id})
        assert response.status_code in (400, 403, 404, 422), (dataset_id, response.text)


def test_csv_limits_and_malformed_headings_are_useful_errors(workspace_client, monkeypatch):
    client, db = workspace_client
    for content in [b'', b'Name,Name\nA,B\n', b'Name,Value\n"unterminated,1\n', b'\xff\xfe\x00']:
        response = client.post('/api/workspace/uploads', files={'file': ('bad.csv', content, 'text/csv')})
        assert response.status_code == 422, response.text
    monkeypatch.setattr(settings, 'max_upload_bytes', 20)
    assert client.post('/api/workspace/uploads', files={'file': ('big.csv', b'A,B\n' + b'1,2\n' * 20)}).status_code == 413
    monkeypatch.setattr(settings, 'max_upload_bytes', 1024)
    monkeypatch.setattr(settings, 'max_rows', 2)
    assert client.post('/api/workspace/uploads', files={'file': ('rows.csv', b'A,B\n1,2\n3,4\n5,6\n')}).status_code == 422
    assert db.query(Dataset).count() == 0


FINANCIAL_CSV = '''State,Financial Year,Budget Allocated (INR),Actual Expenditure (INR),Funds Released (INR),Houses Built
Maharashtra,2024-25,100,50,80,10
Haryana,2024-25,900,810,850,20
Karnataka,2024-25,200,,100,
Tamil Nadu,2024-25,,40,,3
'''


def test_financial_review_uses_weighted_comparable_pairs_and_preserves_nulls(workspace_client):
    client, _ = workspace_client
    uploaded = upload_csv(client, FINANCIAL_CSV, 'financial.csv')
    review = uploaded['review']
    assert review['financial']['allocation'] == 1200
    assert review['financial']['expenditure'] == 900
    assert review['financial']['released'] == 1030
    assert review['financial']['utilization'] == 86
    assert review['financial']['unit'] == 'INR'
    assert review['financial']['comparable_rows'] == 2
    states = {row['state']: row for row in review['by_state']}
    assert states['Karnataka']['expenditure'] is None
    assert states['Tamil Nadu']['allocation'] is None


def test_currency_headers_convert_lakh_and_crore_without_guessing(workspace_client):
    client, _ = workspace_client
    housing = client.post('/api/workspace/review', json={'dataset_id': 'sample:pmay'}).json()
    water = client.post('/api/workspace/review', json={'dataset_id': 'sample:jjm'}).json()
    assert housing['financial']['allocation'] == expected_sum('synthetic_pmay.csv', 'Funds Allocated (lakh)', Decimal(100000))
    assert water['financial']['expenditure'] == expected_sum('synthetic_jjm.csv', 'Expenditure (crore)', Decimal(10000000))
    uploaded = upload_csv(client, 'State,Financial Year,Budget Allocated,Actual Expenditure\nOdisha,2024-25,100,40\n', 'unknown_units.csv')
    info = {column['name']: column for column in uploaded['review']['columns']}
    assert info['Budget Allocated']['unit'] in ('unspecified', None)
    financial = uploaded['review']['financial']
    assert financial is None or financial.get('allocation') is None
    text = str(uploaded['review']['quality']['issues']) + str(uploaded['review']['suggestions'])
    assert any(word in text.lower() for word in ['unit', 'currency'])


def test_duplicate_rows_are_reported_and_do_not_double_financial_totals(workspace_client):
    client, _ = workspace_client
    text = 'State,Financial Year,Budget Allocated (INR),Actual Expenditure (INR)\nOdisha,2024-25,100,40\nOdisha,2024-25,100,40\n'
    review = upload_csv(client, text, 'duplicates.csv')['review']
    assert review['quality']['duplicate_rows'] == 1
    assert review['financial']['allocation'] == 100
    assert review['financial']['expenditure'] == 40
    assert any('duplicate' in str(item).lower() for item in review['suggestions'])


def test_all_example_overview_reads_exactly_three_separate_schemas(workspace_client):
    client, _ = workspace_client
    response = client.post('/api/workspace/overview', json={'dataset_id': 'all-examples'})
    assert response.status_code == 200, response.text
    result = response.json()
    assert result['datasets'] == 3 and result['rows'] == 36
    assert len(result['by_dataset']) == 3
    assert result['allocation'] == 234195000000
    assert result['expenditure'] == 175991550000
    assert result['utilization'] == 75.15
    assert result['is_demo'] is True
    assert any(word in result['scope_note'].lower() for word in ['synthetic', 'example', 'demo'])


def test_suggestions_are_about_selected_csv_and_have_evidence(workspace_client):
    client, _ = workspace_client
    uploaded = upload_csv(client, 'State,Financial Year,Budget Allocated (INR),Actual Expenditure (INR)\nOdisha,2024-25,100,10\nHaryana,2024-25,100,\n', 'low_utilization.csv')
    response = client.post('/api/workspace/suggestions', json=selection(uploaded))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body['dataset']['id'] == uploaded['id']
    assert body['suggestions']
    assert all(item['title'] and item['detail'] and item['evidence'] for item in body['suggestions'])
    assert all(item['priority'] in ('low', 'medium', 'high') for item in body['suggestions'])
    assert any('missing' in str(item).lower() for item in body['suggestions'])


def test_cumulative_counts_select_latest_period_instead_of_adding_snapshots(workspace_client):
    client, _ = workspace_client
    text = 'State,Financial Year,Houses Built\nOdisha,2023-24,100\nHaryana,2023-24,200\nOdisha,2024-25,110\nHaryana,2024-25,210\n'
    review = upload_csv(client, text, 'cumulative_houses.csv')['review']
    metric = next(metric for metric in review['metrics'] if 'houses' in metric['name'].lower())
    assert metric['aggregation'] == 'latest'
    assert metric['value'] == 320
