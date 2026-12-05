"""Questions must use the explicitly selected CSV; all LLM calls are local stubs."""
import importlib
import json

import pytest

from app.config import settings
from app.models import Dataset, FinancialRecord
from test_workspace import FINANCIAL_CSV, selection, upload_csv, workspace_client


def chat(client, dataset, question, history=None):
    payload = dict(selection(dataset), question=question, history=history or [])
    response = client.post('/api/workspace/assistant', json=payload)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result['answer']
    assert all(source['dataset_id'] == dataset['id'] for source in result['sources'])
    return result


def values(response):
    return response.get('result', {}).get('rows', []) if response.get('result') else []


def all_numbers(value):
    if isinstance(value, dict):
        return [number for item in value.values() for number in all_numbers(item)]
    if isinstance(value, list):
        return [number for item in value for number in all_numbers(item)]
    return [value] if isinstance(value, (int, float)) and not isinstance(value, bool) else []


def test_assistant_requires_explicit_dataset_selection(workspace_client):
    client, _ = workspace_client
    response = client.post('/api/workspace/assistant', json={'question': 'What is the expenditure?'})
    assert response.status_code == 422
    for ref in ['all-examples', 'sample:missing', '../../.env']:
        response = client.post('/api/workspace/assistant', json={'dataset_id': ref, 'question': 'What is the expenditure?'})
        assert response.status_code in (400, 403, 404, 422)


def test_assistant_cannot_read_someone_elses_private_upload(workspace_client):
    client, _ = workspace_client
    one = upload_csv(client, 'Category,Quantity\nA,111\n', 'one.csv')
    two = upload_csv(client, 'Category,Quantity\nB,222\n', 'two.csv')
    for token in ['', two['tracking_token']]:
        response = client.post('/api/workspace/assistant', json={'dataset_id': one['id'], 'tracking_token': token, 'question': 'How many rows?'})
        assert response.status_code == 403


def test_numerical_answers_never_use_other_datasets(workspace_client):
    client, db = workspace_client
    selected = upload_csv(client, 'State,Financial Year,Budget Allocated (INR),Actual Expenditure (INR)\nOdisha,2024-25,10000,1234\n', 'selected.csv')
    other = upload_csv(client, 'State,Financial Year,Budget Allocated (INR),Actual Expenditure (INR)\nOdisha,2024-25,99999999,9876543\n', 'unrelated.csv')
    answer = chat(client, selected, 'What is the total expenditure?')
    assert 1234 in all_numbers(answer['result'])
    assert 9876543 not in all_numbers(answer['result'])
    assert 'unrelated.csv' not in json.dumps(answer)
    assert other['id'] not in json.dumps(answer)
    assert db.query(Dataset).count() == 0 and db.query(FinancialRecord).count() == 0


@pytest.mark.parametrize('question,expected', [
    ('What is the total expenditure?', 900),
    ('How much money was spent?', 900),
    ('What is the total budget allocation?', 1200),
    ('What is the total funds released?', 1030),
    ('What is the fund utilization percentage?', 86),
])
def test_common_financial_phrasings_use_correct_distinct_fields(workspace_client, question, expected):
    client, _ = workspace_client
    uploaded = upload_csv(client, FINANCIAL_CSV, 'finances.csv')
    result = chat(client, uploaded, question)
    assert expected in all_numbers(result['result']), result
    assert result['llm_used'] is False


def test_ranking_and_state_comparison_use_selected_financial_measure(workspace_client):
    client, _ = workspace_client
    uploaded = upload_csv(client, FINANCIAL_CSV, 'finances.csv')
    ranking = chat(client, uploaded, 'Which state has the highest expenditure?')
    assert 'Haryana' in json.dumps(values(ranking))
    assert 810 in all_numbers(ranking['result'])
    compared = chat(client, uploaded, 'Compare expenditure in Maharashtra and Haryana')
    text = json.dumps(values(compared))
    assert 'Maharashtra' in text and 'Haryana' in text
    assert 'Tamil Nadu' not in text and 'Karnataka' not in text
    assert 50 in all_numbers(compared['result']) and 810 in all_numbers(compared['result'])


def test_reporting_period_follow_up_keeps_metric_context_within_dataset(workspace_client):
    client, _ = workspace_client
    text = 'State,Financial Year,Budget Allocated (INR),Actual Expenditure (INR)\nOdisha,2023-24,100,30\nOdisha,2024-25,200,80\n'
    uploaded = upload_csv(client, text, 'history.csv')
    first = chat(client, uploaded, 'What is the expenditure in 2023-24?')
    assert 30 in all_numbers(first['result'])
    follow_up = chat(client, uploaded, 'And in 2024-25?', history=[{'role': 'user', 'content': 'What is the expenditure in 2023-24?'}, {'role': 'assistant', 'content': first['answer']}])
    assert 80 in all_numbers(follow_up['result'])
    assert 110 not in all_numbers(follow_up['result'])


def test_generic_csv_questions_work_without_government_schema(workspace_client):
    client, _ = workspace_client
    uploaded = upload_csv(client, 'Product,Units,Score\nA,10,8\nB,20,\nA,5,6\n', 'products.csv')
    units = chat(client, uploaded, 'What is the total Units?')
    assert 35 in all_numbers(units['result'])
    average = chat(client, uploaded, 'What is the average Score?')
    assert 7 in all_numbers(average['result'])
    missing = chat(client, uploaded, 'Which columns have missing values?')
    assert 'Score' in json.dumps(missing)
    assert 1 in all_numbers(missing.get('result'))


def test_unreported_financial_values_are_not_answered_as_zero(workspace_client):
    client, _ = workspace_client
    uploaded = upload_csv(client, 'State,Financial Year,Budget Allocated (INR),Actual Expenditure (INR),Funds Released (INR)\nOdisha,2024-25,100,40,\n', 'unreported.csv')
    result = chat(client, uploaded, 'What is the total funds released?')
    assert not any(row.get('value') == 0 for row in values(result))
    assert any(term in result['answer'].lower() for term in ['unavailable', 'missing', 'not reported', 'no ', 'not contain', 'not available'])


def test_live_generation_context_excludes_personal_row_samples(workspace_client, monkeypatch):
    client, _ = workspace_client
    service = importlib.import_module('app.services.ai.dataset_chat')
    monkeypatch.setattr(settings, 'gemini_api_key', 'test-key-not-real')
    contexts = []

    def fake_generate(system, context, schema=None):
        contexts.append(str(context))
        if schema is not None:
            return {'operation': 'summary', 'aggregation': 'sum', 'filters': [], 'limit': 10, 'ascending': False}
        return 'The selected CSV has two records. The answer uses this file only.'

    monkeypatch.setattr(service, 'generate', fake_generate)
    uploaded = upload_csv(client, 'State,Person Name,Email,Actual Expenditure (INR)\nOdisha,SecretAlice,alice-secret@example.invalid,100\nHaryana,SecretBob,bob-secret@example.invalid,200\n', 'personal.csv')
    result = chat(client, uploaded, 'Summarize this dataset')
    assert contexts, 'Expected a grounded explanation to exercise the stubbed provider.'
    assert 'SecretAlice' not in '\n'.join(contexts) and 'SecretBob' not in '\n'.join(contexts)
    assert 'alice-secret@example.invalid' not in '\n'.join(contexts)
    assert result['llm_used'] is True


def test_validated_semantic_plan_executes_only_allowed_dataframe_operations(workspace_client, monkeypatch):
    client, _ = workspace_client
    service = importlib.import_module('app.services.ai.dataset_chat')
    monkeypatch.setattr(settings, 'gemini_api_key', 'test-key-not-real')
    calls = []

    def fake_generate(system, context, schema=None):
        calls.append(schema)
        if schema is not None:
            return {'operation': 'trend', 'column': 'Funding', 'group_by': 'Period', 'aggregation': 'sum', 'filters': [{'column': 'Area', 'operator': 'eq', 'value': 'Orchard'}], 'limit': 10, 'ascending': True}
        return 'Orchard funding was 10 in 2023 and 25 in 2024, in source units.'

    monkeypatch.setattr(service, 'generate', fake_generate)
    uploaded = upload_csv(client, 'Period,Area,Funding\n2023,Orchard,10\n2024,Orchard,25\n2024,Other,999\n', 'resource.csv')
    result = chat(client, uploaded, 'Please inspect the resource progression for Orchard across reporting windows.')
    assert any(schema is not None for schema in calls)
    assert 10 in all_numbers(result['result']) and 25 in all_numbers(result['result'])
    assert 999 not in all_numbers(result['result'])
    assert result['llm_used'] is True


def test_invalid_generated_plan_is_rejected_without_executing_it(workspace_client, monkeypatch):
    client, db = workspace_client
    service = importlib.import_module('app.services.ai.dataset_chat')
    monkeypatch.setattr(settings, 'gemini_api_key', 'test-key-not-real')

    def fake_generate(system, context, schema=None):
        if schema is not None:
            return {'operation': 'execute', 'code': "__import__('os').system('echo SHOULD_NOT_RUN')", 'column': 'not-a-real-column'}
        return 'Please choose a numeric column from the selected CSV.'

    monkeypatch.setattr(service, 'generate', fake_generate)
    uploaded = upload_csv(client, 'Label,Score\nA,10\nB,20\n', 'scores.csv')
    result = chat(client, uploaded, 'Carry out a bespoke secret computation.')
    assert 'SHOULD_NOT_RUN' not in result['answer']
    assert db.query(Dataset).count() == 0
    assert db.query(FinancialRecord).count() == 0


def test_unavailable_region_is_not_silently_answered_with_all_regions(workspace_client):
    client, _ = workspace_client
    item = upload_csv(client, FINANCIAL_CSV, 'region-check.csv')
    response = chat(client, item, 'What is the expenditure in Goa?')
    assert response['result'] is None
    assert 'no rows for Goa' in response['answer']


def test_column_names_and_scalar_extrema_are_actual_csv_values(workspace_client):
    client, _ = workspace_client
    item = upload_csv(client, 'Score\n40\n75\n', 'scores.csv')
    names = chat(client, item, 'What are the columns?')
    assert 'Score' in names['answer']
    highest = chat(client, item, 'What is the highest Score?')
    assert values(highest)[0]['value'] == 75


def test_cumulative_chat_uses_latest_snapshot_instead_of_summing_snapshots(workspace_client):
    client, _ = workspace_client
    item = upload_csv(client, 'State,Financial Year,Houses Built\nOdisha,2023-24,100\nHaryana,2023-24,200\nOdisha,2024-25,110\nHaryana,2024-25,210\n', 'cumulative_housing.csv')
    response = chat(client, item, 'What is the total houses built?')
    assert values(response)[0]['value'] == 320
    assert 'latest snapshot' in response['result']['calculation']


def test_semantic_plan_limits_are_safely_bounded(monkeypatch):
    import pandas as pd
    from app.services.ai import dataset_chat
    from app.services.workspace import numeric_columns
    frame = pd.DataFrame({'Period': ['2023', '2024'], 'Area': ['Orchard', 'Orchard'], 'Funding': ['10', '25']})
    numeric, info = numeric_columns(frame)
    monkeypatch.setattr(dataset_chat, 'generate', lambda *args, **kwargs: {'operation': 'trend', 'column': 'Funding', 'group_by': 'Period', 'limit': 100})
    plan = dataset_chat.provider_plan('Resource progression', frame, numeric, info, [])
    assert plan.limit == 20
