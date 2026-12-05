"""Public submissions and authenticated, transactional publication workflow."""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import uuid
from pathlib import Path
from typing import Literal, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import limiter, require_admin
from ..config import settings
from ..database import get_db
from ..models import Dataset, FinancialRecord, Location, MappingTemplate, MetricDefinition, Scheme, SchemeMetric, Submission
from ..services.ingestion.engine import MONEY, identify_scheme, normalize, preprocess, profile_frame, propose_mappings, read_frame, schema_hash
from ..services.ingestion.ai_suggestions import suggest_metadata

router = APIRouter(tags=["Dataset ingestion"])


class ColumnMapping(BaseModel):
    column: str = Field(min_length=1, max_length=255)
    field: Literal["state", "district", "year", "allocation", "sanctioned", "released", "expenditure", "beneficiaries", "metric", "ignore"]
    metric_name: Optional[str] = Field(default=None, max_length=150)
    metric_type: Optional[str] = None
    unit: Optional[str] = Field(default=None, max_length=40)
    aggregation: Literal["sum", "mean", "latest"] = "sum"


class NewScheme(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    category: str = Field(default="Other", min_length=2, max_length=100)


class Review(BaseModel):
    scheme_id: Optional[int] = None
    new_scheme: Optional[NewScheme] = None
    mappings: Optional[list[ColumnMapping]] = Field(default=None, max_length=150)
    sheet: Optional[str] = Field(default=None, max_length=255)
    source_verified: bool = False
    replace_dataset_id: Optional[int] = None


class Rejection(BaseModel):
    reason: str = Field(min_length=3, max_length=2000)


def validate_source_url(value, is_demo=False):
    value = (value or "").strip()
    if not value and is_demo:
        return ""
    try:
        parsed = urlparse(value)
        parsed.port  # Validate malformed ports as well as bracketed host syntax.
    except ValueError:
        raise HTTPException(422, "Provide a valid public HTTP(S) source URL without credentials.")
    if len(value) > 2000 or parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
        raise HTTPException(422, "Provide a valid public HTTP(S) source URL without credentials.")
    return value


def submission_dict(submission):
    return {
        "id": submission.id, "tracking_token": submission.tracking_token,
        "filename": submission.filename, "status": submission.status,
        "source_url": submission.source_url, "description": submission.description,
        "is_demo": submission.is_demo, "sheet": submission.sheet,
        "scheme_id": submission.scheme_id, "profile": submission.profile_json or {},
        "identification": submission.identification_json or {}, "mappings": submission.mappings_json or [],
        "report": submission.report_json or {}, "sheets": (submission.profile_json or {}).get("sheets", []),
        "rejection_reason": submission.rejection_reason,
        "created_at": submission.created_at.isoformat() if submission.created_at else None,
    }


def get_submission(db, submission_id):
    submission = db.get(Submission, submission_id)
    if not submission:
        raise HTTPException(404, "Submission not found.")
    return submission


def load_submission_frame(submission, sheet=None):
    try:
        return read_frame(submission.file_path, sheet if sheet is not None else submission.sheet, settings.max_rows, settings.max_excel_uncompressed_bytes)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def analyze_submission(db, submission):
    frame, sheets = load_submission_frame(submission)
    submission.profile_json = profile_frame(frame, sheets)
    if sheets and not submission.sheet:
        submission.sheet = sheets[0]
    schemes = db.query(Scheme).all()
    submission.identification_json = identify_scheme(submission.filename, submission.description, list(frame.columns), schemes)
    submission.scheme_id = submission.identification_json.get("scheme_id")
    template = db.query(MappingTemplate).filter_by(schema_hash=schema_hash(frame.columns)).first()
    if template:
        mappings = [dict(mapping, reasoning="Reused an administrator-approved exact-schema template.", requires_review=True) for mapping in template.mappings_json]
    else:
        mappings = propose_mappings(frame.columns)
        if any(word in normalize(submission.filename + " " + submission.description).split() for word in {"cumulative", "snapshot"}):
            for mapping in mappings:
                if mapping["field"] == "metric":
                    mapping["aggregation"] = "latest"
    ai_notice = None
    if not template:
        mappings, identification, ai_notice = suggest_metadata(mappings, submission.identification_json, schemes)
        submission.identification_json = identification
        submission.scheme_id = identification.get("scheme_id")
    submission.mappings_json = mappings
    result = preprocess(frame, mappings)
    report = result["report"]
    if ai_notice:
        report["warnings"].append(ai_notice)
    hostname = urlparse(submission.source_url).hostname or ""
    if not submission.is_demo and not (hostname.endswith(".gov.in") or hostname.endswith(".nic.in") or hostname in {"gov.in", "nic.in", "data.gov.in"}):
        report["warnings"].append("Source hostname is not a recognized Indian government domain; verify authenticity before publishing.")
    # A changed schema is never automatically approved or transformed with an old template.
    if not template and db.query(MappingTemplate).first():
        report["warnings"].append("This schema has no exact approved template. Review every mapping before import.")
    submission.report_json = report
    submission.status = "Pending Review"
    db.commit()
    return result


@router.post("/submissions", status_code=201)
async def upload_submission(request: Request, file: UploadFile = File(...), source_url: str = Form(""), description: str = Form(""), is_demo: bool = Form(False), sheet: str = Form(""), db: Session = Depends(get_db)):
    limiter.check(request, "upload", 30, 3600)
    filename = Path(file.filename or "dataset").name[:200]
    extension = Path(filename).suffix.lower()
    if extension != ".csv":
        raise HTTPException(422, "Upload a CSV file. This application accepts CSV uploads only.")
    if len(description) > 4000 or len(sheet) > 255:
        raise HTTPException(422, "Description or sheet name is too long.")
    source_url = validate_source_url(source_url, is_demo)
    folder = settings.data_dir / "uploads"
    folder.mkdir(parents=True, exist_ok=True)
    submission_id = uuid.uuid4().hex
    target = folder / f"{submission_id}{extension}"
    size, digest = 0, hashlib.sha256()
    try:
        with target.open("wb") as destination:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > settings.max_upload_bytes:
                    raise HTTPException(413, f"File exceeds the {settings.max_upload_bytes // (1024 * 1024)} MB upload limit.")
                digest.update(chunk)
                destination.write(chunk)
        if not size:
            raise HTTPException(422, "Uploaded file is empty.")
    except Exception:
        target.unlink(missing_ok=True)
        raise
    finally:
        await file.close()
    submission = Submission(id=submission_id, tracking_token=secrets.token_urlsafe(32), filename=filename, file_path=str(target), file_hash=digest.hexdigest(), source_url=source_url, description=description.strip(), is_demo=is_demo, sheet=sheet, status="Processing")
    db.add(submission)
    db.commit()
    try:
        analyze_submission(db, submission)
    except HTTPException as exc:
        submission.status = "Failed"
        submission.report_json = {"errors": [str(exc.detail)]}
        db.commit()
    except Exception:
        # Failed submissions retain the original file for administrator investigation.
        db.rollback()
        submission.status = "Failed"
        submission.report_json = {"errors": ["File processing failed. Check file structure or select a different Excel sheet."]}
        db.commit()
    return submission_dict(submission)


@router.get("/submissions/{submission_id}")
def track_submission(submission_id: str, token: str = "", db: Session = Depends(get_db)):
    submission = get_submission(db, submission_id)
    if not hmac.compare_digest(token, submission.tracking_token):
        raise HTTPException(403, "A valid private tracking token is required.")
    return submission_dict(submission)


@router.get("/admin/submissions", dependencies=[Depends(require_admin)])
def list_submissions(db: Session = Depends(get_db)):
    return [submission_dict(item) for item in db.query(Submission).order_by(Submission.created_at.desc()).all()]


@router.get("/admin/submissions/{submission_id}", dependencies=[Depends(require_admin)])
def admin_submission(submission_id: str, db: Session = Depends(get_db)):
    return submission_dict(get_submission(db, submission_id))


def prepare_review(db, submission, review):
    if submission.status in {"Imported", "Rejected"}:
        raise HTTPException(409, f"Submission is already {submission.status.lower()}.")
    frame, sheets = load_submission_frame(submission, review.sheet)
    if review.mappings is not None:
        mappings = [mapping.model_dump() for mapping in review.mappings]
    elif review.sheet is not None and review.sheet != submission.sheet:
        mappings = propose_mappings(frame.columns)
    else:
        mappings = submission.mappings_json or propose_mappings(frame.columns)
    result = preprocess(frame, mappings)
    # Keep the last administrator decisions and reproducible validation report.
    submission.mappings_json = mappings
    submission.report_json = dict(result["report"], source_verified=review.source_verified)
    submission.profile_json = profile_frame(frame, sheets)
    if review.sheet is not None:
        submission.sheet = review.sheet
    if review.scheme_id is not None:
        scheme = db.get(Scheme, review.scheme_id)
        if not scheme:
            raise HTTPException(422, "Selected scheme does not exist.")
        submission.scheme_id = scheme.id
    return result, frame


@router.post("/admin/submissions/{submission_id}/preview", dependencies=[Depends(require_admin)])
def preview_submission(submission_id: str, review: Review, db: Session = Depends(get_db)):
    submission = get_submission(db, submission_id)
    result, _ = prepare_review(db, submission, review)
    db.commit()
    return dict({key: value for key, value in result.items() if key != "records"}, profile=submission.profile_json, sheets=submission.profile_json.get("sheets", []), sheet=submission.sheet)


def import_submission(db, submission, review):
    """One database transaction publishes only validated rows; reusable by the demo CLI."""
    if db.query(Dataset).filter_by(file_hash=submission.file_hash, is_demo=submission.is_demo).first():
        raise HTTPException(409, "This file has already been imported. Duplicate totals are prevented, including inactive versions.")
    result, frame = prepare_review(db, submission, review)
    if result["report"]["errors"] or not result["records"]:
        raise HTTPException(422, "Resolve validation errors and produce at least one valid record before approval.")
    if not submission.is_demo and not review.source_verified:
        raise HTTPException(422, "Confirm that the official source and reporting period have been independently verified.")
    if review.new_scheme:
        name, category = review.new_scheme.name.strip(), review.new_scheme.category.strip()
        if not name or not category:
            raise HTTPException(422, "New scheme name and category are required.")
        scheme = next((item for item in db.query(Scheme).all() if normalize(item.name) == normalize(name)), None)
        if not scheme:
            scheme = Scheme(name=name, category=category, description="Created through administrator-reviewed dataset ingestion.")
            db.add(scheme)
            db.flush()
        submission.scheme_id = scheme.id
    if not submission.scheme_id:
        raise HTTPException(422, "Select or create a government scheme before approval.")
    replacement = None
    if review.replace_dataset_id is not None:
        replacement = db.get(Dataset, review.replace_dataset_id)
        if not replacement or replacement.scheme_id != submission.scheme_id or replacement.is_demo != submission.is_demo:
            raise HTTPException(422, "A replacement must belong to the same scheme and data mode.")
    existing = db.query(FinancialRecord, Location, Dataset).join(Location, FinancialRecord.location_id == Location.id).join(Dataset, FinancialRecord.dataset_id == Dataset.id).filter(Dataset.active.is_(True), Dataset.is_demo == submission.is_demo, FinancialRecord.scheme_id == submission.scheme_id).all()
    overlapping = set()
    for row in result["records"]:
        for record, location, dataset in existing:
            if replacement and dataset.id == replacement.id:
                continue
            if location.state == row["state"] and record.year == row["year"] and (not location.district or not row["district"] or location.district == row["district"]):
                overlapping.add(dataset.id)
    if overlapping:
        raise HTTPException(409, f"Overlapping scheme, geography and reporting period in active dataset(s) {sorted(overlapping)}. Explicitly replace a dataset version or split the input; totals were not modified.")
    dataset = Dataset(submission_id=submission.id, scheme_id=submission.scheme_id, name=submission.filename, source_url=submission.source_url, is_demo=submission.is_demo, active=True, file_hash=submission.file_hash)
    db.add(dataset)
    db.flush()
    for row in result["records"]:
        district = row["district"] or ""
        location = db.query(Location).filter_by(state=row["state"], district=district).first()
        if not location:
            location = Location(state=row["state"], district=district)
            db.add(location)
            db.flush()
        canonical = {k: v for k, v in row.items() if k != "original_row"}
        record = FinancialRecord(dataset_id=dataset.id, scheme_id=submission.scheme_id, location_id=location.id, year=row["year"], original_row=row["original_row"], row_hash=hashlib.sha256(json.dumps(canonical, sort_keys=True).encode()).hexdigest(), **{field: row[field] for field in MONEY | {"beneficiaries"}})
        db.add(record)
        db.flush()
        for metric in row["metrics"]:
            definition = db.query(MetricDefinition).filter_by(name=metric["name"], unit=metric["unit"], aggregation=metric["aggregation"]).first()
            if not definition:
                definition = MetricDefinition(name=metric["name"], unit=metric["unit"], aggregation=metric["aggregation"])
                db.add(definition)
                db.flush()
            db.add(SchemeMetric(record_id=record.id, metric_definition_id=definition.id, value=metric["value"]))
    template = db.query(MappingTemplate).filter_by(schema_hash=schema_hash(frame.columns)).first()
    if template:
        template.mappings_json = submission.mappings_json
    else:
        db.add(MappingTemplate(schema_hash=schema_hash(frame.columns), mappings_json=submission.mappings_json))
    if replacement:
        replacement.active = False
    submission.status = "Imported"
    db.commit()
    return dict(submission_dict(submission), imported_count=len(result["records"]), dataset_id=dataset.id)


@router.post("/admin/submissions/{submission_id}/approve", dependencies=[Depends(require_admin)])
def approve_submission(submission_id: str, review: Review, db: Session = Depends(get_db)):
    try:
        return import_submission(db, get_submission(db, submission_id), review)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "This dataset or record has already been imported. Refresh and review the existing version.") from exc


@router.post("/admin/submissions/{submission_id}/reject", dependencies=[Depends(require_admin)])
def reject_submission(submission_id: str, rejection: Rejection, db: Session = Depends(get_db)):
    submission = get_submission(db, submission_id)
    if submission.status == "Imported":
        raise HTTPException(409, "Deactivate the published dataset instead of rejecting an imported submission.")
    submission.status, submission.rejection_reason = "Rejected", rejection.reason.strip()
    db.commit()
    return submission_dict(submission)


@router.post("/admin/datasets/{dataset_id}/deactivate", dependencies=[Depends(require_admin)])
def deactivate_dataset(dataset_id: int, db: Session = Depends(get_db)):
    dataset = db.get(Dataset, dataset_id)
    if not dataset:
        raise HTTPException(404, "Dataset not found.")
    dataset.active = False
    db.commit()
    return {"status": "Inactive", "dataset_id": dataset.id}
