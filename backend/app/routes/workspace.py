"""The four-tab workspace's CSV input and selected-file analysis APIs."""
import hashlib
import secrets
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import limiter
from ..config import settings
from ..database import get_db
from ..models import Scheme, Submission
from ..services.ingestion.engine import identify_scheme, profile_frame, propose_mappings
from ..services.workspace import catalog, overview_dataset, read_csv, review_dataset, review_frame

router = APIRouter(prefix='/workspace', tags=['CSV workspace'])


class Selection(BaseModel):
    dataset_id: str = Field(min_length=1, max_length=100)
    tracking_token: Optional[str] = Field(default=None, max_length=100)


@router.get('/catalog')
def get_catalog():
    return catalog()


@router.post('/uploads', status_code=201)
async def upload(request: Request, file: UploadFile = File(...), db: Session = Depends(get_db)):
    limiter.check(request, 'workspace-upload', 30, 3600)
    filename = Path(file.filename or 'dataset.csv').name[:200]
    if Path(filename).suffix.lower() != '.csv':
        raise HTTPException(422, 'Upload a CSV file. Excel, PDF and other file types are not supported.')
    folder = settings.data_dir / 'uploads'
    folder.mkdir(parents=True, exist_ok=True)
    submission_id = uuid.uuid4().hex
    target = folder / f'{submission_id}.csv'
    size, digest = 0, hashlib.sha256()
    try:
        with target.open('wb') as destination:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > settings.max_upload_bytes:
                    raise HTTPException(413, 'CSV exceeds the upload size limit.')
                destination.write(chunk)
                digest.update(chunk)
        frame = read_csv(target)
        identity = identify_scheme(filename, '', list(frame.columns), db.query(Scheme).all())
        submission = Submission(id=submission_id, tracking_token=secrets.token_urlsafe(32), filename=filename,
                                file_path=str(target), file_hash=digest.hexdigest(), source_url='',
                                description='CSV uploaded for private analysis. Not published or independently verified.',
                                is_demo=False, status='Pending Review', sheet='', profile_json=profile_frame(frame),
                                identification_json=identity, mappings_json=propose_mappings(frame.columns), scheme_id=identity.get('scheme_id'))
        db.add(submission)
        db.flush()
        metadata = dict(id='submission:' + submission_id, name=filename, filename=filename,
                        scheme=identity.get('suggested_name') or 'Not identified', is_demo=False,
                        row_count=len(frame), column_count=len(frame.columns), description=submission.description)
        review = review_frame(frame, metadata)
        submission.report_json = review['quality']
        db.commit()
        return dict(id=metadata['id'], tracking_token=submission.tracking_token, name=filename, filename=filename,
                    is_demo=False, row_count=len(frame), created_at=submission.created_at.isoformat(), review=review)
    except Exception:
        db.rollback()
        target.unlink(missing_ok=True)
        raise
    finally:
        await file.close()


@router.post('/review')
def review(selection: Selection, db: Session = Depends(get_db)):
    return review_dataset(db, selection.dataset_id, selection.tracking_token)


@router.post('/overview')
def overview(selection: Selection, db: Session = Depends(get_db)):
    return overview_dataset(db, selection.dataset_id, selection.tracking_token)


@router.post('/suggestions')
def suggestions(selection: Selection, db: Session = Depends(get_db)):
    result = review_dataset(db, selection.dataset_id, selection.tracking_token)
    return dict(dataset=result['dataset'], suggestions=result['suggestions'])
