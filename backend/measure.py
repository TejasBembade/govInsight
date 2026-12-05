"""Reproducible small-fixture measurements; never measures against the user's database."""
import csv
import hashlib
import json
from pathlib import Path
import platform
import secrets
import statistics
import sys
import tempfile
import time
import uuid
from decimal import Decimal

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.config import ROOT, settings
from app.database import Base, get_db
from app.main import app, CATALOG
from app.models import Scheme, Submission
from app.routes.ingestion import Review, analyze_submission, import_submission

EXPECTED = {
    'mgnrega': {'State': 'state', 'Financial Year': 'year', 'Budget Allocated (INR)': 'allocation', 'Actual Expenditure (INR)': 'expenditure', 'Funds Released (INR)': 'released', 'Person Days Generated': 'metric'},
    'pmay': {'State Name': 'state', 'FY': 'year', 'Funds Allocated (lakh)': 'allocation', 'Utilized Funds (lakh)': 'expenditure', 'Houses Built': 'metric'},
    'jjm': {'Region': 'state', 'Reporting Period': 'year', 'Total Budget (crore)': 'allocation', 'Expenditure (crore)': 'expenditure', 'Tap Connections': 'metric'},
}


def main():
    settings.gemini_api_key = ''
    with tempfile.TemporaryDirectory(prefix='govinsight-measure-') as temp:
        engine = create_engine('sqlite:///' + str(Path(temp) / 'measure.db'), connect_args={'check_same_thread': False})
        Base.metadata.create_all(engine)
        factory = sessionmaker(bind=engine, expire_on_commit=False)
        processing, correct, total, rows = [], 0, 0, 0
        reference_expenditure = Decimal(0)
        with factory() as db:
            for name, category, description in CATALOG:
                db.add(Scheme(name=name, category=category, description=description))
            db.commit()
            for short, expected in EXPECTED.items():
                path = ROOT / 'data' / 'samples' / f'synthetic_{short}.csv'
                start = time.perf_counter()
                submission = Submission(id=uuid.uuid4().hex, tracking_token=secrets.token_hex(24), filename=path.name,
                    file_path=str(path), file_hash=hashlib.sha256(path.read_bytes()).hexdigest(), is_demo=True,
                    source_url=f'https://example.invalid/synthetic/{short}', description='Synthetic annual demonstration records.', sheet='', status='Processing')
                db.add(submission)
                db.commit()
                analyze_submission(db, submission)
                observed = {m['column']: m['field'] for m in submission.mappings_json}
                correct += sum(observed.get(c) == f for c, f in expected.items())
                total += len(expected)
                result = import_submission(db, submission, Review(scheme_id=submission.scheme_id))
                elapsed = (time.perf_counter() - start) * 1000
                rows += result['imported_count']
                processing.append(dict(file=path.name, original_rows=submission.report_json['original_rows'], valid_rows=submission.report_json['valid_rows'],
                                       invalid_rows=submission.report_json['invalid_rows'], total_processing_and_commit_ms=round(elapsed, 2)))
                with path.open() as handle:
                    for row in csv.DictReader(handle):
                        col, factor = {'mgnrega': ('Actual Expenditure (INR)', 1), 'pmay': ('Utilized Funds (lakh)', 100000), 'jjm': ('Expenditure (crore)', 10000000)}[short]
                        reference_expenditure += Decimal(row[col].replace('₹', '').replace(',', '').strip()) * factor
        def override_db():
            with factory() as db:
                yield db
        app.dependency_overrides[get_db] = override_db
        client = TestClient(app)
        try:
            latencies = []
            for _ in range(10):
                start = time.perf_counter()
                response = client.get('/api/analytics/overview', params={'mode': 'demo'})
                response.raise_for_status()
                latencies.append((time.perf_counter() - start) * 1000)
            baseline = response.json()
            cases = [
                ('What is the total expenditure?', float(reference_expenditure), lambda r: r['data']['expenditure']),
                ('What is the budget allocation?', baseline['kpis']['allocation'], lambda r: r['data']['allocation']),
                ('What is the utilization?', baseline['kpis']['utilization'], lambda r: r['data']['utilization']),
                ('Which state has highest expenditure?', max(baseline['by_state'], key=lambda r: r['expenditure'])['state'], lambda r: r['answer']),
                ('Show expenditure trend', baseline['trend'][0]['year'], lambda r: r['answer']),
            ]
            answers = []
            for question, expected, extract in cases:
                result = client.post('/api/assistant', json={'question': question, 'mode': 'demo'}).json()
                actual = extract(result)
                passed = expected in actual if isinstance(expected, str) else expected == actual
                answers.append({'question': question, 'expected': expected, 'passed': passed, 'llm_used': result['llm_used']})
            report = {'measured_at': __import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat(),
                      'platform': platform.platform(), 'python': platform.python_version(), 'datasets_processed': len(processing),
                      'distinct_fixture_schemas': len(EXPECTED), 'records_imported': rows, 'datasets': processing,
                      'schema_mapping': {'correct': correct, 'checked': total, 'accuracy_percent': round(correct / total * 100, 2), 'scope': 'Manually specified expected target fields on the three synthetic fixtures; not accuracy on arbitrary government datasets.'},
                      'overview_api_latency_ms': {'samples': len(latencies), 'median': round(statistics.median(latencies), 2), 'min': round(min(latencies), 2), 'max': round(max(latencies), 2), 'scope': 'In-process FastAPI TestClient, 36 records; not network or load performance.'},
                      'assistant_checks': answers, 'assistant_scope': 'Five deterministic structured-answer checks; one uses independent Decimal CSV sums, remaining expected values use the verified overview. No external LLM accuracy claim.',
                      'reference_expenditure_inr': str(reference_expenditure)}
        finally:
            app.dependency_overrides.clear()
            client.close()
            engine.dispose()
    destination = ROOT / 'docs' / 'MEASUREMENTS.json'
    destination.parent.mkdir(exist_ok=True)
    destination.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))
    if not all(item['passed'] for item in answers) or correct != total:
        raise SystemExit('A benchmark correctness check failed.')


if __name__ == '__main__':
    main()
