"""API publication checks using retained official source extracts and isolated storage."""
import csv
import io
import json
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.auth import hash_password, limiter
from app.config import settings
from app.database import Base, get_db
from app.main import app, CATALOG
from app.models import Administrator, Dataset, FinancialRecord, MetricDefinition, Scheme, SchemeMetric

SAMPLES = Path(__file__).resolve().parents[2] / 'data' / 'samples'
OFFICIAL = json.loads((SAMPLES / 'manifest.json').read_text())['official']
COUNTS = {
    'official_mgnrega_releases.csv': (170, 0),
    'official_pmay_cumulative_houses.csv': (32, 2),
    'official_jjm_central_finances.csv': (31, 2),
}


@pytest.fixture
def official_client(tmp_path, monkeypatch):
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    with sessions() as db:
        db.add(Administrator(username='official-reviewer', password_hash=hash_password('isolated-test-password')))
        for name, category, description in CATALOG:
            db.add(Scheme(name=name, category=category, description=description))
        db.commit()
    monkeypatch.setattr(type(settings), 'data_dir', property(lambda _: tmp_path))
    monkeypatch.setattr(settings, 'session_secret', 'isolated-official-test-signing-secret')
    monkeypatch.setattr(settings, 'gemini_api_key', '')
    previous = app.dependency_overrides.copy()

    def isolated_database():
        with sessions() as db:
            yield db

    app.dependency_overrides[get_db] = isolated_database
    limiter.requests.clear()
    # Intentionally omit lifespan: never initialize the user's configured database.
    client = TestClient(app)
    response = client.post('/api/auth/login', json={'username': 'official-reviewer', 'password': 'isolated-test-password'})
    assert response.status_code == 200
    headers = {'Authorization': 'Bearer ' + response.json()['access_token']}
    yield client, sessions, headers, tmp_path
    client.close()
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous)
    limiter.requests.clear()
    engine.dispose()


def upload(client, metadata):
    path = SAMPLES / metadata['file']
    response = client.post('/api/submissions', files={'file': (path.name, path.read_bytes(), 'text/csv')},
                           data={'source_url': metadata['source_url'], 'description': metadata['period'] + '. ' + metadata['limitation'], 'is_demo': 'false'})
    assert response.status_code == 201, response.text
    result = response.json()
    assert result['status'] == 'Pending Review'
    assert result['is_demo'] is False
    assert result['source_url'] == metadata['source_url']
    assert result['profile']['row_count'] == metadata['rows']
    return result


def reviewed(submission):
    mappings = [dict(item) for item in submission['mappings']]
    for item in mappings:
        if item['field'] == 'metric' and 'pmay' in submission['filename']:
            # Administrator confirms that these housing counts are cumulative snapshots.
            item['aggregation'] = 'latest'
    return {'scheme_id': submission['scheme_id'], 'mappings': mappings, 'source_verified': True}


@pytest.mark.parametrize('metadata', OFFICIAL, ids=lambda x: Path(x['file']).stem)
def test_real_source_upload_review_import_and_duplicate_prevention(official_client, metadata):
    client, sessions, headers, storage = official_client
    submission = upload(client, metadata)
    valid, invalid = COUNTS[submission['filename']]
    assert submission['report']['valid_rows'] == valid
    assert submission['report']['invalid_rows'] == invalid
    assert submission['report']['errors'] == []
    assert submission['scheme_id'] is not None
    assert client.get('/api/analytics/overview?mode=official').json()['kpis']['records'] == 0
    assert client.get(f"/api/submissions/{submission['id']}").status_code == 403
    assert client.get(f"/api/submissions/{submission['id']}", params={'token': submission['tracking_token']}).status_code == 200
    payload = reviewed(submission)
    for action in ('preview', 'approve', 'reject'):
        assert client.post(f"/api/admin/submissions/{submission['id']}/{action}", json=payload).status_code == 401
    unverified = client.post(f"/api/admin/submissions/{submission['id']}/approve", headers=headers,
                             json={**payload, 'source_verified': False})
    assert unverified.status_code == 422
    with sessions() as db:
        assert db.query(Dataset).count() == db.query(FinancialRecord).count() == 0
    preview = client.post(f"/api/admin/submissions/{submission['id']}/preview", headers=headers, json=payload)
    assert preview.status_code == 200, preview.text
    assert preview.json()['report']['valid_rows'] == valid
    approved = client.post(f"/api/admin/submissions/{submission['id']}/approve", headers=headers, json=payload)
    assert approved.status_code == 200, approved.text
    published = approved.json()
    assert published['status'] == 'Imported' and published['imported_count'] == valid
    overview = client.get('/api/analytics/overview?mode=official').json()
    assert overview['kpis']['records'] == valid
    assert client.get('/api/analytics/overview?mode=demo').json()['kpis']['records'] == 0
    assert all(row['source_url'] == metadata['source_url'] and row['original_row'] >= 2 for row in overview['records'])
    sources = client.get('/api/sources?mode=official').json()
    assert len(sources) == 1 and sources[0]['record_count'] == valid
    assert sources[0]['source_url'] == metadata['source_url']
    if 'mgnrega' in submission['filename']:
        assert overview['kpis']['allocation'] is None and overview['kpis']['expenditure'] is None
        assert overview['kpis']['utilization'] is None and overview['kpis']['released'] > 0
        source_rows = csv.DictReader(io.StringIO((SAMPLES / metadata['file']).read_text()))
        independent_sum = sum(Decimal(row['Funds Released (crore)']) for row in source_rows) * 10000000
        assert Decimal(str(overview['kpis']['released'])) == independent_sum
    elif 'pmay' in submission['filename']:
        assert overview['kpis']['allocation'] is None and overview['kpis']['expenditure'] is None
        assert len(overview['metrics']) == 3
        assert all(metric['aggregation'] == 'latest' and metric['year'] == '2025' for metric in overview['metrics'])
        assert all(metric['unit'] == 'count' for metric in overview['metrics'])
        assert {metric['name'] for metric in overview['metrics']} == {'target houses', 'houses sanctioned', 'houses constructed'}
    else:
        assert overview['kpis']['allocation'] > 0 and overview['kpis']['expenditure'] > 0
        assert overview['kpis']['released'] is None
    duplicate = upload(client, metadata)
    response = client.post(f"/api/admin/submissions/{duplicate['id']}/approve", headers=headers, json=reviewed(duplicate))
    assert response.status_code == 409
    assert client.get('/api/analytics/overview?mode=official').json()['kpis'] == overview['kpis']
    rejected = client.post(f"/api/admin/submissions/{duplicate['id']}/reject", headers=headers,
                           json={'reason': 'Duplicate official source extract already published.'})
    assert rejected.status_code == 200 and rejected.json()['status'] == 'Rejected'
    assert client.get('/api/analytics/overview?mode=official').json()['kpis'] == overview['kpis']
    assert client.post(f"/api/admin/datasets/{published['dataset_id']}/deactivate").status_code == 401
    assert client.post(f"/api/admin/datasets/{published['dataset_id']}/deactivate", headers=headers).status_code == 200
    assert client.get('/api/analytics/overview?mode=official').json()['kpis']['records'] == 0
    assert client.get('/api/sources?mode=official').json() == []
    assert len(list((storage / 'uploads').glob('*.csv'))) == 2


def test_all_three_official_schemas_coexist_without_semantic_conflation(official_client):
    client, sessions, headers, _ = official_client
    for metadata in OFFICIAL:
        submission = upload(client, metadata)
        response = client.post(f"/api/admin/submissions/{submission['id']}/approve", headers=headers, json=reviewed(submission))
        assert response.status_code == 200, response.text
    result = client.get('/api/analytics/overview?mode=official').json()
    assert result['kpis']['records'] == 233
    assert result['kpis']['schemes'] == 3
    assert len(result['sources']) == 3
    assert {source['source_url'] for source in result['sources']} == {metadata['source_url'] for metadata in OFFICIAL}
    scheme_rows = {row['scheme']: row for row in result['by_scheme']}
    assert scheme_rows['MGNREGA']['released'] > 0 and scheme_rows['MGNREGA']['expenditure'] is None
    assert scheme_rows['PMAY']['allocation'] is None and scheme_rows['PMAY']['utilization'] is None
    assert scheme_rows['Jal Jeevan Mission']['allocation'] > 0
    # Releases from MGNREGA cannot enter JJM's comparable allocation/expenditure ratio.
    assert result['kpis']['utilization'] == scheme_rows['Jal Jeevan Mission']['utilization']
    assert client.get('/api/analytics/overview?mode=demo').json()['kpis']['records'] == 0
    with sessions() as db:
        assert db.query(FinancialRecord).count() == 233
        assert db.query(Dataset).filter(Dataset.is_demo.is_(False), Dataset.active.is_(True)).count() == 3
        definitions = db.query(MetricDefinition).all()
        assert len(definitions) == 3 and all(item.aggregation == 'latest' for item in definitions)
        assert db.query(SchemeMetric).count() == 32 * 3
