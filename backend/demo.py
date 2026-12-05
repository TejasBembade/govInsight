"""Load or reset only synthetic demo records. Official records are never modified."""
import argparse
import hashlib
from pathlib import Path
import secrets
import sys
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from app.config import ROOT, settings
from app.database import SessionLocal
from app.main import initialize_database
from app.models import Dataset, Document, FinancialRecord, SchemeMetric, Submission
from app.routes.ingestion import Review, analyze_submission, import_submission
from app.services.ai.retrieval import chunks_for_pages


def reset_demo(db):
    dataset_ids = [d.id for d in db.query(Dataset).filter(Dataset.is_demo.is_(True))]
    record_ids = [r.id for r in db.query(FinancialRecord).filter(FinancialRecord.dataset_id.in_(dataset_ids))]
    db.query(SchemeMetric).filter(SchemeMetric.record_id.in_(record_ids)).delete(synchronize_session=False)
    db.query(FinancialRecord).filter(FinancialRecord.id.in_(record_ids)).delete(synchronize_session=False)
    db.query(Dataset).filter(Dataset.id.in_(dataset_ids)).delete(synchronize_session=False)
    db.query(Submission).filter(Submission.is_demo.is_(True)).delete(synchronize_session=False)
    db.query(Document).filter(Document.is_demo.is_(True)).delete(synchronize_session=False)
    db.commit()
    print('Synthetic demo records reset. Official records were preserved.')


def load_demo(db):
    # Demo data uses the same review and validation functions as the HTTP workflow.
    settings.gemini_api_key = ''
    for name in ('mgnrega', 'pmay', 'jjm'):
        path = ROOT / 'data' / 'samples' / f'synthetic_{name}.csv'
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if db.query(Dataset).filter_by(file_hash=digest, is_demo=True).first():
            print(f'{path.name}: already imported; skipped.')
            continue
        submission = Submission(id=uuid.uuid4().hex, tracking_token=secrets.token_urlsafe(32), filename=path.name,
                                file_path=str(path), file_hash=digest, source_url=f'https://example.invalid/synthetic/{name}',
                                description='SYNTHETIC demonstration: invented annual values, not government statistics.', is_demo=True,
                                sheet='', status='Processing')
        db.add(submission)
        db.commit()
        analyze_submission(db, submission)
        result = import_submission(db, submission, Review(scheme_id=submission.scheme_id))
        print(f"{path.name}: {result['imported_count']} validated rows imported to demo mode.")
    if not db.query(Document).filter_by(name='Synthetic demonstration guide', is_demo=True).first():
        text = ('Synthetic demonstration guide. These records are invented for GovInsight testing and are not government statistics. '
                'The synthetic PMAY dataset reports annual houses constructed. The synthetic MGNREGA dataset reports person days generated. '
                'The synthetic Jal Jeevan Mission dataset reports tap connections. These indicators have different units and cannot be added together. '
                'Fund utilization in GovInsight is expenditure divided by positive allocation for comparable records. '
                'Low utilization suggests reviewing reporting completeness and delivery schedules; it does not establish failure or corruption.')
        db.add(Document(name='Synthetic demonstration guide', file_path='synthetic-builtin', source_url='https://example.invalid/synthetic/guide',
                        is_demo=True, chunks_json=chunks_for_pages([text]), pages=1))
        db.commit()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['load', 'reset', 'reload'])
    action = parser.parse_args().action
    initialize_database()
    with SessionLocal() as db:
        if action in ('reset', 'reload'):
            reset_demo(db)
        if action in ('load', 'reload'):
            load_demo(db)


if __name__ == '__main__':
    main()
