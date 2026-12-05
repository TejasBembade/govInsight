"""Integration checks against isolated SQLite, with no external AI calls."""
import base64
import csv
import hashlib
import hmac
import io
import json
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.auth import hash_password, limiter
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import Administrator, Dataset, Document, FinancialRecord, Location, MetricDefinition, Scheme, SchemeMetric
from app.routes import ai
from app.services.ai.provider import ProviderUnavailable
from app.services.ai.retrieval import chunks_for_pages, retrieve


@pytest.fixture
def analytics_client(tmp_path, monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine, expire_on_commit=False)()
    session.add(Administrator(username="reviewer", password_hash=hash_password("test-password-123")))
    session.commit()
    monkeypatch.setattr(type(settings), "data_dir", property(lambda _: tmp_path))
    monkeypatch.setattr(settings, "session_secret", "test-session-secret-not-a-real-secret")
    monkeypatch.setattr(settings, "gemini_api_key", "")
    previous_overrides = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = lambda: session
    limiter.requests.clear()
    # No lifespan context: do not initialize or touch the user's configured database.
    client = TestClient(app)
    yield client, session
    client.close()
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous_overrides)
    limiter.requests.clear()
    session.close()
    engine.dispose()


def authenticate(client):
    response = client.post("/api/auth/login", json={"username": "reviewer", "password": "test-password-123"})
    assert response.status_code == 200, response.text
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def add_dataset(db, scheme, name, rows, *, demo=True, active=True):
    dataset = Dataset(scheme_id=scheme.id, name=name, source_url=f"https://example.gov.in/{name}",
                      is_demo=demo, active=active, file_hash=hashlib.sha256(name.encode()).hexdigest())
    db.add(dataset)
    db.flush()
    result = []
    for index, row in enumerate(rows, 2):
        row = dict(row)
        state, district = row.pop("state"), row.pop("district", "")
        location = db.query(Location).filter_by(state=state, district=district).first()
        if not location:
            location = Location(state=state, district=district)
            db.add(location)
            db.flush()
        record = FinancialRecord(dataset_id=dataset.id, scheme_id=scheme.id, location_id=location.id,
                                 original_row=index, row_hash=f"{name}-{index}", **row)
        db.add(record)
        db.flush()
        result.append(record)
    db.commit()
    return dataset, result


def seed_finances(db):
    scheme = Scheme(name="MGNREGA", category="Rural development", description="Employment support")
    db.add(scheme)
    db.flush()
    add_dataset(db, scheme, "demo.csv", [
        dict(state="Maharashtra", year="2023-24", allocation=100, expenditure=50, released=80, beneficiaries=10),
        dict(state="Haryana", year="2023-24", allocation=900, expenditure=810, released=900, beneficiaries=30),
        dict(state="Karnataka", year="2023-24", allocation=200, expenditure=None),
        dict(state="Tamil Nadu", year="2023-24", allocation=None, expenditure=40),
        dict(state="Maharashtra", year="2024-25", allocation=200, expenditure=80),
        dict(state="Haryana", year="2024-25", allocation=100, expenditure=90),
    ])
    add_dataset(db, scheme, "inactive.csv", [dict(state="Gujarat", year="2023-24", allocation=999999, expenditure=999999)], active=False)
    add_dataset(db, scheme, "official.csv", [dict(state="Odisha", year="2023-24", allocation=5000, expenditure=4000)], demo=False)
    return scheme


def test_weighted_paired_utilization_preserves_missing_values(analytics_client):
    client, db = analytics_client
    scheme = seed_finances(db)
    response = client.get("/api/analytics/overview", params={"mode": "demo", "year": "2023-24"})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["kpis"]["allocation"] == 1200
    assert data["kpis"]["expenditure"] == 900
    # Comparable pairs are 100/50 and 900/810. Do not average 50% and 90%,
    # and do not add an unmatched allocation or expenditure to this ratio.
    assert data["kpis"]["utilization"] == 86
    assert data["kpis"]["gap"] == 140
    assert data["kpis"]["beneficiaries"] == 40
    assert data["kpis"]["records"] == 4
    records = {r["state"]: r for r in data["records"]}
    assert records["Karnataka"]["expenditure"] is None
    assert records["Tamil Nadu"]["allocation"] is None
    assert client.get("/api/analytics/overview", params={"scheme_id": scheme.id}).json()["kpis"]["beneficiaries"] is None


def test_modes_inactive_datasets_and_filters_are_isolated(analytics_client):
    client, db = analytics_client
    seed_finances(db)
    official = client.get("/api/analytics/overview", params={"mode": "official"}).json()
    assert official["kpis"]["allocation"] == 5000
    assert official["kpis"]["records"] == 1
    assert {r["state"] for r in official["records"]} == {"Odisha"}
    demo = client.get("/api/analytics/filters").json()
    assert "Odisha" not in demo["states"] and "Gujarat" not in demo["states"]
    filtered = client.get("/api/analytics/overview", params={"state": "Maharashtra", "year": "2024-25", "category": "Rural development"}).json()
    assert filtered["kpis"]["expenditure"] == 80
    assert filtered["kpis"]["utilization"] == 40
    assert client.get("/api/analytics/overview", params={"mode": "mixed"}).status_code == 422
    empty = client.get("/api/analytics/overview", params={"state": "No matching state"}).json()
    assert empty["kpis"]["records"] == 0
    assert empty["kpis"]["allocation"] is None and empty["kpis"]["utilization"] is None


def test_filtered_csv_export_and_source_provenance(analytics_client):
    client, db = analytics_client
    seed_finances(db)
    response = client.get("/api/analytics/export", params={"state": "Maharashtra", "year": "2024-25"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(response.text)))
    assert len(rows) == 1 and rows[0]["expenditure"] == "80.0"
    assert rows[0]["source_url"] == "https://example.gov.in/demo.csv"
    assert rows[0]["original_row"] == "6"
    sources = client.get("/api/sources", params={"mode": "demo"}).json()
    assert [s["name"] for s in sources] == ["demo.csv"]
    assert sources[0]["record_count"] == 6
    assert sources[0]["year"] == "2023-24 to 2024-25"


def test_csv_text_cannot_become_spreadsheet_formula(analytics_client):
    client, db = analytics_client
    scheme = Scheme(name="=HYPERLINK(1)", category="Other")
    db.add(scheme)
    db.flush()
    add_dataset(db, scheme, "formula.csv", [dict(state="@malicious", year="2024-25", allocation=100)])
    rows = list(csv.DictReader(io.StringIO(client.get("/api/analytics/export").text)))
    assert rows[0]["scheme"].startswith("'=")
    assert rows[0]["state"].startswith("'@")


def test_dynamic_metrics_use_declared_aggregation_and_available_years(analytics_client):
    client, db = analytics_client
    scheme = Scheme(name="PMAY", category="Housing")
    db.add(scheme)
    db.flush()
    _, records = add_dataset(db, scheme, "housing.csv", [
        dict(state="Maharashtra", year="2023-24"), dict(state="Haryana", year="2023-24"),
        dict(state="Maharashtra", year="2024-25"), dict(state="Haryana", year="2024-25"),
    ])
    for name, aggregation, values in [
        ("Cumulative houses", "latest", [100, 200, 110, 210]),
        ("Houses constructed", "sum", [10, 20, 30, 40]),
        ("Completion rate", "mean", [20, 40, 60, 80]),
        ("Latest completion rate", "latest", [20, 40, 60, 80]),
    ]:
        definition = MetricDefinition(name=name, unit="percent" if 'completion' in name.lower() else "count", aggregation=aggregation)
        db.add(definition)
        db.flush()
        for record, value in zip(records, values):
            db.add(SchemeMetric(record_id=record.id, metric_definition_id=definition.id, value=value))
    db.commit()
    data = client.get("/api/analytics/overview", params={"scheme_id": scheme.id}).json()
    metrics = {m["name"]: m for m in data["metrics"]}
    assert metrics["Cumulative houses"]["value"] == 320
    assert metrics["Cumulative houses"]["year"] == "2024-25"
    assert metrics["Houses constructed"]["value"] == 100
    assert metrics["Completion rate"]["value"] == 50
    assert metrics['Latest completion rate']['value'] == 70
    schemes = client.get("/api/schemes").json()
    assert schemes[0]["years"] == ["2024-25", "2023-24"]
    assert data["kpis"]["expenditure"] is None


def test_login_and_protected_documents_reject_bad_or_expired_tokens(analytics_client):
    client, _ = analytics_client
    assert client.get("/api/admin/documents").status_code == 401
    assert client.post("/api/admin/documents", files={"file": ("notes.txt", b"notes")}).status_code == 401
    assert client.post("/api/auth/login", json={"username": "reviewer", "password": "wrong"}).status_code == 401
    headers = authenticate(client)
    assert client.get("/api/admin/documents", headers=headers).status_code == 200
    assert client.get("/api/admin/documents", headers={"Authorization": "Bearer broken"}).status_code == 401
    assert client.get("/api/admin/documents", headers={"Authorization": headers["Authorization"] + "tampered"}).status_code == 401
    payload = base64.urlsafe_b64encode(json.dumps({"id": 1, "exp": int(time.time()) - 1}).encode()).rstrip(b"=")
    signature = hmac.new(settings.session_secret.encode(), payload, hashlib.sha256).hexdigest()
    assert client.get("/api/admin/documents", headers={"Authorization": f"Bearer {payload.decode()}.{signature}"}).status_code == 401
    assert client.get("/api/admin/documents").headers["cache-control"] == "no-store"


def test_text_document_upload_retrieval_citations_and_duplicate_prevention(analytics_client):
    client, db = analytics_client
    headers = authenticate(client)
    text = "The employment programme provides wage employment to rural households. Eligibility requires residence in a rural household."
    response = client.post("/api/admin/documents", headers=headers, files={"file": ("employment-guideline.txt", text)},
                           data={"is_demo": "true", "source_url": "https://example.gov.in/employment-guideline"})
    assert response.status_code == 200, response.text
    assert response.json()["pages"] == 1 and response.json()["chunks"] > 0
    duplicate = client.post("/api/admin/documents", headers=headers, files={"file": ("employment-guideline.txt", text)}, data={"is_demo": "true"})
    assert duplicate.status_code == 409
    answer = client.post("/api/assistant", json={"question": "What is the employment programme objective and eligibility?", "mode": "demo"}).json()
    assert answer["kind"] == "document" and answer["llm_used"] is False
    assert "rural households" in answer["answer"]
    assert answer["sources"][0]["name"] == "employment-guideline.txt" and answer["sources"][0]["page"] == 1
    assert retrieve(db, "employment eligibility", mode="official") == []
    assert db.query(Document).count() == 1


def test_real_pdf_upload_extracts_page_aware_evidence(analytics_client):
    client, _ = analytics_client
    sample = Path(__file__).resolve().parents[2] / "data/samples/official/originals/rural_development_budget_2025_26.pdf"
    response = client.post("/api/admin/documents", headers=authenticate(client),
                           files={"file": (sample.name, sample.read_bytes(), "application/pdf")},
                           data={"source_url": "https://www.indiabudget.gov.in/budget2025-26/doc/eb/sbe87.pdf", "is_demo": "false"})
    assert response.status_code == 200, response.text
    assert response.json()["pages"] == 4
    answer = client.post("/api/assistant", json={"question": "What does the Department of Rural Development document say about rural housing?", "mode": "official"}).json()
    assert answer["kind"] == "document" and answer["sources"]
    assert all(s["name"] == sample.name and 1 <= s["page"] <= 4 for s in answer["sources"])
    assert all(s["url"].endswith("sbe87.pdf") for s in answer["sources"])


def test_document_validation_rejects_bad_format_and_missing_provenance(analytics_client):
    client, _ = analytics_client
    headers = authenticate(client)
    assert client.post("/api/admin/documents", headers=headers, files={"file": ("bad.exe", b"bad")}, data={"is_demo": "true"}).status_code == 422
    assert client.post("/api/admin/documents", headers=headers, files={"file": ("bad.pdf", b"not a pdf")}, data={"is_demo": "true"}).status_code == 422
    assert client.post("/api/admin/documents", headers=headers, files={"file": ("empty.txt", b"")}, data={"is_demo": "true"}).status_code == 422
    assert client.post("/api/admin/documents", headers=headers, files={"file": ("official.txt", b"official text")}).status_code == 422


def test_chunking_preserves_pages_and_overlap():
    chunks = chunks_for_pages(["a" * 1500, "second page evidence"], size=1200, overlap=180)
    assert [c["page"] for c in chunks] == [1, 1, 2]
    assert len(chunks[1]["text"]) == 480
    assert chunks[-1]["text"] == "second page evidence"


def test_structured_assistant_highest_comparison_trend_and_history(analytics_client):
    client, db = analytics_client
    seed_finances(db)
    highest = client.post("/api/assistant", json={"question": "Which state has the highest expenditure under MGNREGA in 2023-24?"}).json()
    assert highest["kind"] == "structured" and highest["llm_used"] is False
    assert "Haryana: 810.00 INR" in highest["answer"]
    assert "MGNREGA; 2023-24" in highest["answer"]
    assert highest["sources"][0]["url"] == "https://example.gov.in/demo.csv"
    comparison = client.post("/api/assistant", json={"question": "Compare expenditure between Maharashtra and Haryana for MGNREGA in 2023-24"}).json()
    assert "Maharashtra: 50.00 INR" in comparison["answer"] and "Haryana: 810.00 INR" in comparison["answer"]
    assert "Tamil Nadu:" not in comparison["answer"]
    trend = client.post("/api/assistant", json={"question": "Show the MGNREGA expenditure trend"}).json()
    assert "2023-24: 900.00 INR" in trend["answer"] and "2024-25: 170.00 INR" in trend["answer"]
    followup = client.post("/api/assistant", json={"question": "And its expenditure?", "history": [{"role": "user", "content": "MGNREGA in Maharashtra in 2024-25"}]}).json()
    assert followup["data"]["expenditure"] == 80
    assert "synthetic" in followup["answer"].lower()


def test_assistant_missing_data_and_provider_failure_are_honest(analytics_client, monkeypatch):
    client, _ = analytics_client
    missing = client.post("/api/assistant", json={"question": "What is total expenditure in 2024-25?", "mode": "official"}).json()
    assert "No published records" in missing["answer"] and missing["sources"] == []
    assert missing["data"]["expenditure"] is None
    headers = authenticate(client)
    client.post("/api/admin/documents", headers=headers, files={"file": ("guideline.txt", b"Employment eligibility guidelines require rural residence.")}, data={"is_demo": "true"})
    monkeypatch.setattr(settings, "gemini_api_key", "test-key-never-sent")

    def unavailable(*args, **kwargs):
        raise ProviderUnavailable("The AI provider is unavailable, timed out, or returned an invalid response.")

    monkeypatch.setattr(ai, "generate", unavailable)
    response = client.post("/api/assistant", json={"question": "What do employment eligibility guidelines require?"})
    assert response.status_code == 200
    answer = response.json()
    assert answer["llm_used"] is False and "unavailable" in answer["notice"]
    assert "rural residence" in answer["answer"] and answer["sources"][0]["page"] == 1


def test_recommendations_have_real_evidence_and_source_scope(analytics_client):
    client, db = analytics_client
    seed_finances(db)
    findings = client.get("/api/insights", params={"year": "2024-25", "state": "Maharashtra"}).json()
    low = next(f for f in findings if f["issue"] == "Low fund utilization")
    assert "40.00%" in low["evidence"]
    assert low["scheme"] == "MGNREGA" and low["year"] == "2024-25"
    assert low["source_url"] == "https://example.gov.in/demo.csv"
    assert all(f["state"] == "Maharashtra" for f in findings)
    assert "corruption" not in json.dumps(findings).lower()


def seed_multiple_schemes(db):
    employment = seed_finances(db)
    housing = Scheme(name="PMAY", category="Housing")
    water = Scheme(name="Jal Jeevan Mission", category="Water")
    db.add_all([housing, water])
    db.flush()
    _, house_records = add_dataset(db, housing, "housing.csv", [dict(state="Maharashtra", year="2023-24", allocation=300, expenditure=150, beneficiaries=5)])
    _, water_records = add_dataset(db, water, "water.csv", [dict(state="Maharashtra", year="2023-24", allocation=8000, expenditure=7000, beneficiaries=40)])
    employment_record = db.query(FinancialRecord).filter_by(scheme_id=employment.id, year="2023-24").first()
    for record, name, value in [(employment_record, "person-days generated", 999),
                                (house_records[0], "houses constructed", 1234),
                                (water_records[0], "tap connections", 777)]:
        metric = MetricDefinition(name=name, unit="count", aggregation="sum")
        db.add(metric)
        db.flush()
        db.add(SchemeMetric(record_id=record.id, metric_definition_id=metric.id, value=value))
    db.commit()


def test_assistant_beneficiaries_are_counts_for_one_scheme_period_only(analytics_client):
    client, db = analytics_client
    seed_multiple_schemes(db)
    answer = client.post("/api/assistant", json={"question": "How many beneficiaries under MGNREGA in 2023-24?"}).json()
    assert answer["data"]["beneficiaries"] == 40
    first_paragraph = answer["answer"].split("\n\n")[0]
    assert "beneficiar" in first_paragraph.lower() and "40" in first_paragraph
    assert "INR" not in first_paragraph and "900" not in first_paragraph
    unavailable = client.post("/api/assistant", json={"question": "Total beneficiaries across schemes in 2023-24?"}).json()
    assert unavailable["data"]["beneficiaries"] is None
    assert any(word in unavailable["answer"].lower() for word in ("unavailable", "single scheme", "cannot", "not available"))


def test_assistant_compares_the_two_named_schemes_only(analytics_client):
    client, db = analytics_client
    seed_multiple_schemes(db)
    answer = client.post("/api/assistant", json={"question": "Compare expenditure between MGNREGA and PMAY"}).json()
    assert "MGNREGA: 1,070.00 INR" in answer["answer"]
    assert "PMAY: 150.00 INR" in answer["answer"]
    assert "Maharashtra:" not in answer["answer"]
    assert "Jal Jeevan Mission" not in answer["answer"]
    assert {s["name"] for s in answer["sources"]} == {"demo.csv", "housing.csv"}


def test_assistant_housing_question_does_not_return_unrelated_indicators(analytics_client):
    client, db = analytics_client
    seed_multiple_schemes(db)
    answer = client.post("/api/assistant", json={"question": "How many houses were constructed in 2023-24?"}).json()
    assert "houses constructed" in answer["answer"].lower() and "1,234.00" in answer["answer"]
    assert "person-days" not in answer["answer"].lower()
    assert "tap connections" not in answer["answer"].lower()


def test_gap_recommendation_uses_only_comparable_allocation(analytics_client, monkeypatch):
    client, db = analytics_client
    scheme = Scheme(name="PMAY", category="Housing")
    db.add(scheme)
    db.flush()
    add_dataset(db, scheme, "districts.csv", [
        dict(state="Maharashtra", district="Pune", year="2024-25", allocation=100, expenditure=10),
        dict(state="Maharashtra", district="Nagpur", year="2024-25", allocation=1000, expenditure=None),
    ])
    monkeypatch.setattr(settings, "large_gap_threshold", 0.4)
    findings = client.get("/api/insights").json()
    # Paired gap is 90 / 100 = 90%, not 90 / 1100 = 8.18%.
    gap = next(f for f in findings if f["issue"] == "Allocation–expenditure gap")
    assert "90.00" in gap["evidence"] and "Maharashtra" == gap["state"]


@pytest.mark.parametrize("question,values", [
    ("Show the MGNREGA allocation trend", [100, 200]),
    ("Show the MGNREGA funds released trend", [70, 120]),
    ("Show the MGNREGA sanctioned funds trend", [80, 150]),
])
def test_assistant_financial_trends_use_the_requested_metric(analytics_client, question, values):
    client, db = analytics_client
    scheme = Scheme(name="MGNREGA", category="Rural development")
    db.add(scheme)
    db.flush()
    add_dataset(db, scheme, "trends.csv", [
        dict(state="Maharashtra", year="2023-24", allocation=100, expenditure=20, released=70, sanctioned=80),
        dict(state="Maharashtra", year="2024-25", allocation=200, expenditure=50, released=120, sanctioned=150),
    ])
    answer = client.post("/api/assistant", json={"question": question}).json()["answer"]
    assert f"2023-24: {values[0]:,.2f} INR" in answer
    assert f"2024-25: {values[1]:,.2f} INR" in answer
    assert "Expenditure by reporting period" not in answer


def test_recommendations_do_not_compare_calendar_snapshots_with_financial_years(analytics_client):
    client, db = analytics_client
    scheme = Scheme(name="PMAY", category="Housing")
    db.add(scheme)
    db.flush()
    _, records = add_dataset(db, scheme, "periods.csv", [
        dict(state="Maharashtra", year="2023", allocation=100, expenditure=100),
        dict(state="Maharashtra", year="2024-25", allocation=100, expenditure=1),
        dict(state="Haryana", year="2023-24", allocation=100, expenditure=100),
        dict(state="Haryana", year="2024-25", allocation=100, expenditure=1),
    ])
    definition = MetricDefinition(name="houses constructed", unit="count", aggregation="sum")
    db.add(definition)
    db.flush()
    for record, value in zip(records, [500, 1, 500, 1]):
        db.add(SchemeMetric(record_id=record.id, metric_definition_id=definition.id, value=value))
    db.commit()
    findings = client.get("/api/insights").json()
    historical = [f for f in findings if f["issue"] in ("Unusual expenditure change", "Declining performance indicator")]
    assert {f["state"] for f in historical} == {"Haryana"}
    assert {f["issue"] for f in historical} == {"Unusual expenditure change", "Declining performance indicator"}


def test_recommendations_cite_every_contributing_district_dataset(analytics_client):
    client, db = analytics_client
    scheme = Scheme(name="PMAY", category="Housing")
    db.add(scheme)
    db.flush()
    first, _ = add_dataset(db, scheme, "z-first.csv", [dict(state="Maharashtra", district="Pune", year="2024-25", allocation=100, expenditure=10)])
    second, _ = add_dataset(db, scheme, "a-second.csv", [dict(state="Maharashtra", district="Nagpur", year="2024-25", allocation=200, expenditure=80)])
    finding = next(f for f in client.get("/api/insights").json() if f["issue"] == "Low fund utilization")
    assert "30.00%" in finding["evidence"]
    expected = {first.id: first, second.id: second}
    assert {source["dataset_id"] for source in finding["sources"]} == set(expected)
    for source in finding["sources"]:
        assert source["name"] == expected[source["dataset_id"]].name
        assert source["url"] == expected[source["dataset_id"]].source_url
    assert finding["source_url"] == expected[finding["dataset_id"]].source_url


@pytest.mark.parametrize('schema', [None, {'type': 'OBJECT', 'properties': {'answer': {'type': 'STRING'}}}])
def test_provider_adapter_uses_bounded_rest_request_without_deprecated_parameters(monkeypatch, schema):
    from app.services.ai import provider
    monkeypatch.setattr(settings, 'gemini_api_key', 'unit-test-placeholder')
    monkeypatch.setattr(settings, 'gemini_model', 'gemini-3.5-flash-lite')
    captured = {}

    class Result:
        def raise_for_status(self):
            pass

        def json(self):
            text = '{"answer":"Evidence"}' if schema else 'Evidence'
            return {'candidates': [{'content': {'parts': [{'text': text}]}}]}

    def fake_post(url, **kwargs):
        captured.update(url=url, **kwargs)
        return Result()

    monkeypatch.setattr(provider.httpx, 'post', fake_post)
    result = provider.generate('Use evidence only.', 'Context', schema)
    assert result == ({'answer': 'Evidence'} if schema else 'Evidence')
    assert captured['url'].endswith('/gemini-3.5-flash-lite:generateContent')
    assert captured['timeout'] == 25
    assert captured['headers']['x-goog-api-key'] == 'unit-test-placeholder'
    assert 'temperature' not in captured['json']['generationConfig']
    assert 'unit-test-placeholder' not in json.dumps(captured['json'])
    if schema:
        assert captured['json']['generationConfig']['responseSchema'] == schema


def test_provider_network_failure_returns_safe_local_fallback_error(monkeypatch):
    from app.services.ai import provider
    monkeypatch.setattr(settings, 'gemini_api_key', 'unit-test-placeholder')

    def timeout(*args, **kwargs):
        raise provider.httpx.ReadTimeout('sensitive upstream details')

    monkeypatch.setattr(provider.httpx, 'post', timeout)
    with pytest.raises(ProviderUnavailable) as error:
        provider.generate('System', 'Context')
    assert 'unavailable' in str(error.value)
    assert 'sensitive upstream details' not in str(error.value)
