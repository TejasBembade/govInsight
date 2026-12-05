import io

import pandas as pd
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.auth import limiter, require_admin
from app.config import settings
from app.database import Base, get_db
from app.models import Dataset, FinancialRecord, Scheme
from app.routes.ingestion import router
from app.services.ingestion.engine import identify_scheme, normalize_year, parse_number, preprocess, propose_mappings, read_frame


@pytest.fixture
def ingestion_client(tmp_path, monkeypatch):
    monkeypatch.setattr(type(settings), 'data_dir', property(lambda _: tmp_path))
    monkeypatch.setattr(settings, 'gemini_api_key', '')
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine)
    db = sessions()
    for name, category in [("MGNREGA", "Rural development"), ("PMAY", "Housing"), ("Jal Jeevan Mission", "Water")]:
        db.add(Scheme(name=name, category=category))
    db.commit()
    app = FastAPI()
    app.include_router(router, prefix="/api")
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[require_admin] = lambda: "test-admin"
    limiter.requests.clear()
    with TestClient(app) as client:
        yield client, db, app
    db.close()
    engine.dispose()


@pytest.mark.parametrize("value,unit,expected", [("₹1,20,000", "INR", 120000), ("1.25", "lakh", 125000), ("2.4 crore", "crore", 24000000), ("", "crore", None), ("NA", "INR", None)])
def test_monetary_conversion(value, unit, expected):
    assert parse_number(value, unit, True) == expected


@pytest.mark.parametrize("value,unit", [("-1", "INR"), ("no money", "INR"), ("1", None), ("1 lakh", "crore"), ("inf", "INR"), ("1e308", "crore"), ("1e23", "INR")])
def test_invalid_money_requires_review(value, unit):
    with pytest.raises(ValueError):
        parse_number(value, unit, True)


def test_financial_year_and_unknown_identity():
    assert normalize_year("FY 2024/2025") == "2024-25"
    assert normalize_year("2024") == "2024"
    with pytest.raises(ValueError):
        normalize_year("2024-26")
    assert identify_scheme("file.csv", "miscellaneous data", ["State", "Budget"], [])["suggested_name"] == "Unknown scheme"


@pytest.mark.parametrize('source', ['https://[bad', 'https://example.gov.in:wrong', 'https://user:secret@example.gov.in/source'])
def test_malformed_source_returns_validation_error(ingestion_client, source):
    client, _, _ = ingestion_client
    response = client.post('/api/submissions', files={'file': ('data.csv', 'State,FY\nMaharashtra,2024-25\n')}, data={'source_url': source})
    assert response.status_code == 422


def test_missing_units_and_quarantine():
    frame = pd.DataFrame({"State": ["Maharashtra", "Haryana", "Odisha"], "Financial Year": ["2024-25"] * 3, "Budget Allocated": ["100", "200", ""], "Actual Expenditure (INR)": ["40", "bad", "20"]})
    mappings = propose_mappings(frame.columns)
    assert preprocess(frame, mappings)["report"]["errors"]
    next(m for m in mappings if m["field"] == "allocation")["unit"] = "INR"
    result = preprocess(frame, mappings)
    assert result["report"]["valid_rows"] == 2
    assert result["report"]["invalid_rows"] == 1
    assert result["records"][1]["allocation"] is None


SCHEMAS = [
    ("mgnrega.csv", "State,Financial Year,Budget Allocated (INR),Actual Expenditure (INR),Person Days Generated\nMaharashtra,2024-25,1000000,500000,250\nHaryana,2024-25,2000000,1500000,350\n", 1, 3000000, 2000000, "person days generated"),
    ("pmay.csv", "State Name,FY,Funds Allocated (lakh),Utilized Funds (lakh),Houses Built\nMaharashtra,2024/25,10,5,50\nHaryana,2024/25,20,15,100\n", 2, 3000000, 2000000, "houses constructed"),
    ("jjm.csv", "Region,Reporting Period,Total Budget (crore),Expenditure (crore),Tap Connections\nMaharashtra,2024-25,1,0.5,1500\nHaryana,2024-25,2,1.5,2000\n", 3, 30000000, 20000000, "tap connections"),
]


@pytest.mark.parametrize("filename,content,scheme_id,allocation,expenditure,metric", SCHEMAS)
def test_upload_review_import_three_schemas(ingestion_client, filename, content, scheme_id, allocation, expenditure, metric):
    client, db, _ = ingestion_client
    uploaded = client.post("/api/submissions", files={"file": (filename, content, "text/csv")}, data={"is_demo": "true"})
    assert uploaded.status_code == 201, uploaded.text
    submission = uploaded.json()
    assert submission["status"] == "Pending Review"
    assert submission["identification"]["scheme_id"] == scheme_id
    assert db.query(FinancialRecord).count() == 0
    tracking = client.get(f"/api/submissions/{submission['id']}", params={"token": submission["tracking_token"]})
    assert tracking.status_code == 200
    assert client.get(f"/api/submissions/{submission['id']}").status_code == 403
    review = {"scheme_id": scheme_id, "mappings": submission["mappings"]}
    preview = client.post(f"/api/admin/submissions/{submission['id']}/preview", json=review)
    assert preview.status_code == 200, preview.text
    assert preview.json()["report"]["valid_rows"] == 2
    assert preview.json()["preview"][0]["metrics"][0]["name"] == metric
    approved = client.post(f"/api/admin/submissions/{submission['id']}/approve", json=review)
    assert approved.status_code == 200, approved.text
    assert approved.json()["imported_count"] == 2
    records = db.query(FinancialRecord).all()
    assert float(sum(r.allocation for r in records)) == allocation
    assert float(sum(r.expenditure for r in records)) == expenditure
    duplicate = client.post("/api/submissions", files={"file": (filename, content, "text/csv")}, data={"is_demo": "true"}).json()
    response = client.post(f"/api/admin/submissions/{duplicate['id']}/approve", json=review)
    assert response.status_code == 409
    assert db.query(FinancialRecord).count() == 2


def test_rejection_and_protection(ingestion_client):
    client, db, app = ingestion_client
    filename, content, scheme_id, *_ = SCHEMAS[0]
    submission = client.post("/api/submissions", files={"file": (filename, content)}, data={"is_demo": "true"}).json()
    rejected = client.post(f"/api/admin/submissions/{submission['id']}/reject", json={"reason": "Source could not be verified"})
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "Rejected"
    assert db.query(FinancialRecord).count() == 0
    assert client.post(f"/api/admin/submissions/{submission['id']}/approve", json={"scheme_id": scheme_id}).status_code == 409
    del app.dependency_overrides[require_admin]
    assert client.get("/api/admin/submissions").status_code == 401
    assert client.post(f"/api/admin/submissions/{submission['id']}/approve", json={}).status_code == 401
    assert client.post("/api/admin/datasets/1/deactivate").status_code == 401


def test_excel_sheet_selection_and_archive_limit(tmp_path):
    target = tmp_path / "multi.xlsx"
    with pd.ExcelWriter(target, engine="openpyxl") as writer:
        pd.DataFrame({"Notes": ["Select data sheet"]}).to_excel(writer, sheet_name="Readme", index=False)
        pd.DataFrame({"State": ["Odisha"], "FY": ["2024-25"], "Budget (INR)": ["12000"]}).to_excel(writer, sheet_name="Data", index=False)
    frame, sheets = read_frame(target, "Data", 50, 5000000)
    assert sheets == ["Readme", "Data"]
    assert frame.iloc[0]["State"] == "Odisha"
    with pytest.raises(ValueError, match="expands"):
        read_frame(target, "Data", 50, 1)


def test_wide_format_and_overlapping_totals():
    frame = pd.DataFrame({"State": ["Odisha"], "Budget (INR) 2023-24": ["100"], "Expenditure (INR) 2023-24": ["60"], "Budget (INR) 2024-25": ["200"], "Expenditure (INR) 2024-25": ["80"]})
    result = preprocess(frame, propose_mappings(frame.columns))
    assert not result["report"]["errors"], result["report"]
    assert len(result["records"]) == 2
    assert {r["year"] for r in result["records"]} == {"2023-24", "2024-25"}
    mixed = pd.DataFrame({"State": ["Odisha", "Odisha"], "District": ["", "Puri"], "FY": ["2024-25"] * 2, "Budget (INR)": ["100", "50"]})
    result = preprocess(mixed, propose_mappings(mixed.columns))
    assert len(result["records"]) == 0
    assert result["report"]["invalid_rows"] == 2


def test_overlapping_versions_require_explicit_replacement(ingestion_client):
    client, db, _ = ingestion_client
    filename, content, scheme_id, *_ = SCHEMAS[0]
    one = client.post("/api/submissions", files={"file": (filename, content)}, data={"is_demo": "true"}).json()
    approved = client.post(f"/api/admin/submissions/{one['id']}/approve", json={"scheme_id": scheme_id}).json()
    two = client.post("/api/submissions", files={"file": (filename, content.replace("500000", "600000"))}, data={"is_demo": "true"}).json()
    assert client.post(f"/api/admin/submissions/{two['id']}/approve", json={"scheme_id": scheme_id}).status_code == 409
    replaced = client.post(f"/api/admin/submissions/{two['id']}/approve", json={"scheme_id": scheme_id, "replace_dataset_id": approved["dataset_id"]})
    assert replaced.status_code == 200, replaced.text
    assert db.query(Dataset).filter_by(active=True).count() == 1


def test_official_source_verification_required(ingestion_client):
    client, db, _ = ingestion_client
    filename, content, scheme_id, *_ = SCHEMAS[0]
    submission = client.post("/api/submissions", files={"file": (filename, content)}, data={"source_url": "https://example.gov.in/data.csv"}).json()
    assert client.post(f"/api/admin/submissions/{submission['id']}/approve", json={"scheme_id": scheme_id}).status_code == 422
    assert db.query(FinancialRecord).count() == 0
    assert client.post(f"/api/admin/submissions/{submission['id']}/approve", json={"scheme_id": scheme_id, "source_verified": True}).status_code == 200


def test_invalid_files_are_bounded(ingestion_client):
    client, _, _ = ingestion_client
    assert client.post("/api/submissions", files={"file": ("bad.exe", b"bad")}, data={"is_demo": "true"}).status_code == 422
    invalid = client.post("/api/submissions", files={"file": ("bad.csv", b"State,State\nA,B")}, data={"is_demo": "true"})
    assert invalid.status_code == 201
    assert invalid.json()["status"] == "Failed"
    assert "Duplicate" in invalid.json()["report"]["errors"][0]


def test_ai_mapping_is_validated_and_never_guesses_money_units(monkeypatch):
    from app.services.ingestion import ai_suggestions
    monkeypatch.setattr(ai_suggestions.settings, "gemini_api_key", "test-key")
    mappings = propose_mappings(["Area", "Unusual Sum"])
    response = {"scheme_id": 9999, "scheme_confidence": .9, "explanation": "untrusted", "mappings": [
        {"column": "Unusual Sum", "field": "expenditure", "unit": "crore", "confidence": .9, "reasoning": "May represent spending"},
        {"column": "Not a source column", "field": "allocation", "unit": "INR", "confidence": .9, "reasoning": "Fabricated"}]}
    monkeypatch.setattr(ai_suggestions, "generate", lambda *args: response)
    updated, identification, notice = ai_suggestions.suggest_metadata(mappings, {"scheme_id": None}, [])
    assert updated[1]["field"] == "expenditure"
    assert updated[1]["unit"] is None
    assert len(updated) == 2
    assert identification["scheme_id"] is None
    assert notice is None
    response["mappings"][0]["field"] = "execute_python"
    fallback, _, notice = ai_suggestions.suggest_metadata(mappings, {"scheme_id": None}, [])
    assert fallback == mappings
    assert "unavailable" in notice


def test_duplicate_metric_mapping_is_rejected():
    frame = pd.DataFrame({"State": ["Odisha"], "FY": ["2024-25"], "Houses Built": ["20"], "Houses Completed": ["30"]})
    report = preprocess(frame, propose_mappings(frame.columns))["report"]
    assert "same metric" in " ".join(report["errors"])


def test_conflicting_geographic_rows_are_all_quarantined():
    frame = pd.DataFrame({'State': ['Odisha', 'Odisha', 'Haryana'], 'FY': ['2024-25'] * 3, 'Expenditure (INR)': ['100', '200', '50']})
    result = preprocess(frame, propose_mappings(frame.columns))
    assert result['report']['valid_rows'] == 1
    assert result['report']['invalid_rows'] == 2
    assert result['records'][0]['state'] == 'Haryana'


def test_percentages_require_nonadditive_aggregation():
    frame = pd.DataFrame({'State': ['Odisha'], 'FY': ['2024-25'], 'Coverage': ['50%']})
    mappings = propose_mappings(frame.columns)
    mappings[-1].update(field='metric', metric_name='Coverage', unit='percent')
    assert any('cannot be summed' in error for error in preprocess(frame, mappings)['report']['errors'])
    mappings[-1]['aggregation'] = 'mean'
    assert preprocess(frame, mappings)['records'][0]['metrics'][0]['value'] == 50
