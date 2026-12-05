"""Bounded file profiling and deterministic, reviewable dataset transformations."""
import csv
import hashlib
import io
import json
import math
import re
import time
import zipfile
from collections import Counter
from pathlib import Path

import pandas as pd
from rapidfuzz import fuzz, process

MONEY = {"allocation", "sanctioned", "released", "expenditure"}
METRIC_UNITS = {"count", "percent", "days", "households", "hectares", "km", "number", "ratio", "houses", "connections", "toilets"}
FIELDS = MONEY | {"state", "district", "year", "beneficiaries", "metric", "ignore"}
ALIASES = {
    "state": ["state", "state name", "region", "province"],
    "district": ["district", "district name"],
    "year": ["year", "financial year", "fiscal year", "reporting period", "fy"],
    "allocation": ["budget allocated", "allocation", "allocated budget", "funds allocated", "total budget", "budget allocation", "budget"],
    "sanctioned": ["funds sanctioned", "sanctioned amount", "amount sanctioned"],
    "released": ["funds released", "released funds", "amount released", "release"],
    "expenditure": ["expenditure", "actual expenditure", "amount spent", "utilized funds", "funds utilized", "total expenditure", "expenditure incurred"],
    "beneficiaries": ["beneficiary count", "beneficiaries", "total beneficiaries", "number of beneficiaries"],
}
METRICS = {
    "person days generated": ["person days", "employment days", "person days generated", "mandays generated"],
    "houses constructed": ["houses built", "houses constructed", "houses completed"],
    "houses sanctioned": ["houses sanctioned", "sanctioned houses"],
    "target houses": ["target houses", "houses targeted"],
    "toilets constructed": ["toilets constructed", "toilets built", "ihhl constructed"],
    "farmers benefited": ["farmers benefited", "farmers covered", "farmers beneficiaries"],
    "tap connections": ["tap connections", "functional household tap connections", "fhtc"],
}
KNOWN = [
    ("MGNREGA", "Rural development", ["mgnrega", "nrega", "mahatma gandhi national rural employment", "person days", "employment days"]),
    ("PMAY", "Housing", ["pmay", "pradhan mantri awas", "houses constructed", "houses built"]),
    ("Swachh Bharat Mission", "Sanitation", ["swachh bharat", "sbm", "toilets constructed", "ihhl"]),
    ("PM-KISAN", "Agriculture", ["pm kisan", "pradhan mantri kisan", "farmers benefited"]),
    ("Jal Jeevan Mission", "Water", ["jal jeevan", "jjm", "tap connections", "fhtc"]),
]
STATE_NAMES = ["Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry"]
STATE_ALIASES = {"orissa": "Odisha", "uttaranchal": "Uttarakhand", "nct of delhi": "Delhi", "new delhi": "Delhi", "tamilnadu": "Tamil Nadu", "pondicherry": "Puducherry", "jammu kashmir": "Jammu and Kashmir", "andaman nicobar islands": "Andaman and Nicobar Islands", "andaman nicobar": "Andaman and Nicobar Islands", "andaman and nicobar": "Andaman and Nicobar Islands", "dadra nagar haveli daman diu": "Dadra and Nagar Haveli and Daman and Diu", "dadra and nagar haveli daman and diu": "Dadra and Nagar Haveli and Daman and Diu"}
NULLS = {"", "na", "n/a", "nan", "none", "null", "-", "--", "..", "not available", "nd", "nr"}


def normalize(value):
    return re.sub(r"[^a-z0-9]+", " ", str(value).lower()).strip()


def json_value(value):
    if pd.isna(value):
        return None
    if hasattr(value, "item"):
        value = value.item()
    return value if isinstance(value, (str, int, float, bool)) else str(value)


def read_frame(path, sheet, max_rows, max_excel_bytes):
    """Read no more than the configured limit and reject archive expansion bombs."""
    path = Path(path)
    sheets = []
    try:
        if path.suffix.lower() == ".csv":
            text = path.read_bytes().decode("utf-8-sig")
            header = next(csv.reader(io.StringIO(text)), [])
            if len(header) != len(set(header)):
                raise ValueError("Duplicate column headings are ambiguous; rename them before upload.")
            frame = pd.read_csv(io.StringIO(text), dtype=str, keep_default_na=False, nrows=max_rows + 1)
        else:
            with zipfile.ZipFile(path) as archive:
                if sum(i.file_size for i in archive.infolist()) > max_excel_bytes:
                    raise ValueError("Excel archive expands beyond the permitted size.")
            with pd.ExcelFile(path, engine="openpyxl") as book:
                sheets = book.sheet_names
                selected = sheet or sheets[0]
                if selected not in sheets:
                    raise ValueError("Selected Excel sheet was not found.")
                # Read header as data first so Pandas cannot silently rename duplicate headings.
                raw = pd.read_excel(book, sheet_name=selected, header=None, dtype=str, keep_default_na=False, nrows=max_rows + 2)
                if raw.empty:
                    raise ValueError("The selected sheet is empty.")
                header = [str(v).strip() for v in raw.iloc[0].tolist()]
                if len(header) != len(set(header)):
                    raise ValueError("Duplicate column headings are ambiguous; rename them before upload.")
                frame = raw.iloc[1:].copy()
                frame.columns = header
        if len(frame) > max_rows:
            raise ValueError(f"Dataset exceeds the {max_rows:,}-row limit. Split it into non-overlapping files.")
        if frame.empty or len(frame.columns) == 0:
            raise ValueError("Dataset has no records.")
        if len(frame.columns) > 150:
            raise ValueError("Dataset exceeds the 150-column limit.")
        frame.columns = [str(c).strip() for c in frame.columns]
        if not all(frame.columns) or len(frame.columns) != len(set(frame.columns)):
            raise ValueError("Column headings must be nonempty and unique after trimming.")
        return frame.reset_index(drop=True), sheets
    except (UnicodeDecodeError, pd.errors.ParserError, pd.errors.EmptyDataError, zipfile.BadZipFile, KeyError, OSError) as exc:
        raise ValueError("Cannot parse this file. Use a UTF-8 CSV or an unencrypted .xlsx workbook.") from exc


def profile_frame(frame, sheets=None):
    return {
        "row_count": len(frame), "duplicate_rows": int(frame.duplicated().sum()), "sheets": sheets or [],
        "columns": [{"name": c, "dtype": infer_dtype(frame[c]), "missing": int(frame[c].apply(is_missing).sum()), "samples": [json_value(x) for x in frame[c].head(3)]} for c in frame.columns],
        "preview": [{c: json_value(v) for c, v in row.items()} for row in frame.head(8).to_dict("records")],
    }


def is_missing(value):
    return value is None or (not isinstance(value, str) and pd.isna(value)) or str(value).strip().lower() in NULLS


def infer_dtype(series):
    sample = [str(v).strip().replace(",", "") for v in series.head(100) if not is_missing(v)]
    if not sample:
        return "empty"
    if pd.to_numeric(pd.Series(sample), errors="coerce").notna().all():
        return "numeric text"
    return "text"


def schema_hash(columns):
    return hashlib.sha256(json.dumps(sorted(str(c) for c in columns)).encode()).hexdigest()


def identify_scheme(filename, description, columns, schemes):
    # Sample cell contents deliberately stay local and are not required for known schemas.
    text = normalize(" ".join([filename, description or "", *columns]))
    candidates = []
    for name, category, terms in KNOWN:
        matches = [term for term in terms if normalize(term) in text]
        if matches:
            # Explicit scheme names are stronger evidence than a performance indicator.
            confidence = .97 if any(normalize(term) in text for term in terms[:2]) else .78
            candidates.append((confidence, name, category, matches))
    for scheme in schemes:
        if normalize(scheme.name) in text:
            candidates.append((.98, scheme.name, scheme.category, [scheme.name]))
    if not candidates:
        # Fuzzy matching needs a high threshold and only compares names, never fabricates identity.
        for scheme in schemes:
            score = fuzz.partial_ratio(normalize(scheme.name), text)
            if len(normalize(scheme.name)) > 7 and score >= 94:
                candidates.append((.72, scheme.name, scheme.category, ["high fuzzy name similarity"]))
    if not candidates:
        return {"scheme_id": None, "suggested_name": "Unknown scheme", "category": "Unclassified", "confidence": 0, "explanation": "Insufficient identifying evidence. Select an existing scheme or create a reviewed new scheme.", "requires_confirmation": True}
    candidates.sort(reverse=True)
    confidence, name, category, matches = candidates[0]
    ambiguous = len({c[1] for c in candidates if c[0] >= confidence - .05}) > 1
    if ambiguous:
        return {"scheme_id": None, "suggested_name": "Unknown scheme", "category": "Unclassified", "confidence": .4, "explanation": "Conflicting scheme evidence; administrator must resolve the scheme.", "requires_confirmation": True}
    scheme = next((s for s in schemes if normalize(s.name) == normalize(name) or normalize(name) in normalize(s.name)), None)
    return {"scheme_id": scheme.id if scheme else None, "suggested_name": scheme.name if scheme else name, "category": category, "confidence": confidence, "explanation": "Matched local evidence: " + ", ".join(matches), "requires_confirmation": True}


def detect_unit(column):
    text = normalize(column)
    if re.search(r"\b(crore|crores|cr)\b", text):
        return "crore"
    if re.search(r"\b(lakh|lakhs|lac|lacs)\b", text):
        return "lakh"
    if re.search(r"\b(inr|rupees|rupee|rs)\b", text) or "₹" in str(column):
        return "INR"
    return None


def propose_mappings(columns):
    result = []
    all_aliases = {alias: field for field, aliases in ALIASES.items() for alias in aliases}
    metric_aliases = {alias: metric for metric, aliases in METRICS.items() for alias in aliases}
    for column in columns:
        clean = normalize(column)
        clean = re.sub(r"\b(in|inr|rs|rupees|rupee|lakh|lakhs|lac|crore|crores|cr)\b", " ", clean)
        clean = " ".join(clean.split())
        # A year suffix supports safe wide financial/metric tables with no explicit year column.
        clean = re.sub(r"\b(?:19|20)\d{2}\s+(?:\d{2}|(?:19|20)\d{2})\b", "", clean).strip()
        field, metric, score, reason = "ignore", None, 0, "Unrecognized column; excluded unless reviewed."
        if clean in all_aliases:
            field, score, reason = all_aliases[clean], 1, "Exact normalized alias match."
        elif clean in metric_aliases:
            field, metric, score, reason = "metric", metric_aliases[clean], 1, "Known scheme indicator alias."
        else:
            match = process.extractOne(clean, list(all_aliases) + list(metric_aliases), scorer=fuzz.ratio)
            if match and match[1] >= 84:
                alias, confidence, _ = match
                field = all_aliases.get(alias, "metric")
                metric = metric_aliases.get(alias)
                score, reason = round(confidence / 100, 2), "Fuzzy column alias match; verify semantics."
        unit = detect_unit(column) if field in MONEY else "count" if field in {"metric", "beneficiaries"} else None
        result.append({"column": str(column), "field": field, "metric_name": metric, "metric_type": "financial" if field in MONEY else "indicator" if field == "metric" else "dimension", "unit": unit, "aggregation": "sum", "confidence": score, "reasoning": reason, "requires_review": field == "ignore" or score < .95 or (field in MONEY and not unit)})
    return result


def normalize_year(value):
    if is_missing(value):
        return None
    text = str(value).strip().replace("–", "-").replace("/", "-")
    match = re.fullmatch(r"(?:FY\s*)?((?:19|20)\d{2})(?:\s*-\s*(\d{2}|(?:19|20)\d{2}))?", text, re.I)
    if not match:
        raise ValueError("Reporting period must be YYYY or YYYY-YY.")
    start = int(match[1])
    if match[2]:
        end = int(match[2]) if len(match[2]) == 4 else (start // 100) * 100 + int(match[2])
        if end < start:
            end += 100
        if end != start + 1:
            raise ValueError("Financial year end must follow its start.")
        return f"{start}-{str(end)[-2:]}"
    return str(start)


def normalize_state(value):
    if is_missing(value):
        return None
    text = normalize(value)
    if text in STATE_ALIASES:
        return STATE_ALIASES[text]
    exact = next((state for state in STATE_NAMES if normalize(state) == text), None)
    if exact:
        return exact
    # Do not fuzzy-correct geography silently: a typo can change a region.
    raise ValueError(f"Unknown state/UT '{str(value)[:60]}'; correct the source value.")


def parse_number(value, unit=None, monetary=False):
    if is_missing(value):
        return None
    text = str(value).strip()
    if monetary and unit not in {"INR", "lakh", "crore"}:
        raise ValueError("Financial unit requires explicit INR/lakh/crore confirmation.")
    embedded = detect_unit(text)
    if monetary and embedded and embedded != unit:
        raise ValueError("Cell currency unit conflicts with the approved column unit.")
    has_percent = "%" in text
    text = re.sub(r"(?:₹|\bINR\b|\bRs\.?|\brupees?\b|\bcrores?\b|\blakhs?\b|\blacs?\b|%)", "", text, flags=re.I).strip().replace(",", "")
    if re.fullmatch(r"\(.*\)", text):
        text = "-" + text[1:-1]
    try:
        number = float(text)
    except (ValueError, TypeError) as exc:
        raise ValueError("Invalid numeric value.") from exc
    if not math.isfinite(number) or number < 0:
        raise ValueError("Values must be finite and nonnegative.")
    if has_percent and unit != "percent":
        raise ValueError("Percentage value requires percent unit.")
    if unit == "percent" and number > 100:
        raise ValueError("Percentage is greater than 100.")
    converted = number * ({"INR": 1, "lakh": 100000, "crore": 10000000}[unit] if monetary else 1)
    if not math.isfinite(converted) or converted >= 1e22:
        raise ValueError("Value exceeds the supported numeric storage range.")
    return converted


def preprocess(frame, mappings):
    started = time.perf_counter()
    valid, invalid, seen = [], [], set()
    columns = set(frame.columns)
    errors = []
    mapped = [m for m in mappings if m.get("field") != "ignore"]
    if len({m["column"] for m in mappings}) != len(mappings):
        errors.append("Each source column may be mapped only once.")
    for mapping in mappings:
        field = mapping.get("field")
        if mapping.get("column") not in columns or field not in FIELDS:
            errors.append("Mapping references an unknown column or standardized field.")
        if field in MONEY and mapping.get("unit") not in {"INR", "lakh", "crore"}:
            errors.append(f"{mapping['column']}: confirm the monetary unit.")
        if field == "metric" and (not mapping.get("metric_name") or mapping.get("unit") not in METRIC_UNITS or mapping.get("aggregation", "sum") not in {"sum", "mean", "latest"}):
            errors.append(f"{mapping['column']}: metric name, supported unit, and aggregation are required.")
        if field == "metric" and mapping.get("unit") == "percent" and mapping.get("aggregation", "sum") == "sum":
            errors.append(f"{mapping['column']}: percentages cannot be summed; select mean or latest.")
    dimensions = [m["field"] for m in mapped if m["field"] in {"state", "district", "year"}]
    if dimensions.count("state") != 1:
        errors.append("Map exactly one state column. National totals require a separate, explicitly supported structure.")
    if any(dimensions.count(field) > 1 for field in {"district", "year"}):
        errors.append("Map no more than one district/year column.")
    has_year = "year" in dimensions
    wide = {}
    for mapping in mapped:
        match = re.search(r"((?:19|20)\d{2})[-/–](\d{2}|(?:19|20)\d{2})", mapping["column"])
        if match and mapping["field"] in MONEY | {"metric", "beneficiaries"}:
            wide[mapping["column"]] = normalize_year(match.group())
    if wide and has_year:
        errors.append("Both a reporting-period column and year-suffixed measurements exist; choose a single structure.")
    if not has_year and not wide:
        errors.append("Map a financial year column, or use unambiguous year-suffixed measurement columns.")
    if not any(m["field"] in MONEY | {"metric", "beneficiaries"} for m in mapped):
        errors.append("Map at least one financial value or performance indicator.")
    if wide and any(m["field"] in MONEY | {"metric", "beneficiaries"} and m["column"] not in wide for m in mapped):
        errors.append("All measurements in a wide-format table must include a financial year suffix.")
    for year in set(wide.values()) if wide else [None]:
        active = [m for m in mapped if m["field"] in MONEY | {"beneficiaries"} and (not wide or wide.get(m["column"]) == year)]
        fields = [m["field"] for m in active]
        if len(fields) != len(set(fields)):
            errors.append("Multiple columns map to the same financial field/period; choose one to avoid double counting.")
        metric_keys = [(str(m.get("metric_name", "")).strip(), m.get("unit"), m.get("aggregation", "sum")) for m in mapped if m["field"] == "metric" and (not wide or wide.get(m["column"]) == year)]
        if len(metric_keys) != len(set(metric_keys)):
            errors.append("Multiple columns map to the same metric/period; choose one to avoid double counting.")
    errors = list(dict.fromkeys(errors))
    duplicate_rows = int(frame.duplicated().sum())
    if not errors:
        for index, row in frame.iterrows():
            row_number = int(index) + 2
            raw_key = tuple(str(row[c]).strip() for c in frame.columns)
            if raw_key in seen:
                invalid.append({"row": row_number, "errors": ["Duplicate source row; excluded."]})
                continue
            seen.add(raw_key)
            periods = sorted(set(wide.values())) if wide else [None]
            for period in periods:
                result = {"state": None, "district": None, "year": period, **{field: None for field in MONEY}, "beneficiaries": None, "metrics": [], "original_row": row_number}
                row_errors = []
                for mapping in mapped:
                    field, column = mapping["field"], mapping["column"]
                    if wide and column in wide and wide[column] != period:
                        continue
                    value = row[column]
                    try:
                        if field == "state":
                            result[field] = normalize_state(value)
                        elif field == "district":
                            result[field] = None if is_missing(value) else " ".join(str(value).split()).title()
                        elif field == "year":
                            result[field] = normalize_year(value)
                        elif field in MONEY:
                            result[field] = parse_number(value, mapping.get("unit"), monetary=True)
                        elif field == "beneficiaries":
                            parsed = parse_number(value, "count")
                            if parsed is not None and not parsed.is_integer():
                                raise ValueError("Beneficiary counts must be integers.")
                            result[field] = parsed
                        elif field == "metric":
                            parsed = parse_number(value, mapping.get("unit"))
                            if parsed is not None:
                                result["metrics"].append({"name": str(mapping["metric_name"]).strip(), "unit": mapping.get("unit", "count"), "aggregation": mapping.get("aggregation", "sum"), "value": parsed})
                    except ValueError as exc:
                        row_errors.append(f"{column}: {exc}")
                if not result["state"] or not result["year"]:
                    row_errors.append("State and reporting period are required.")
                if all(result[field] is None for field in MONEY | {"beneficiaries"}) and not result["metrics"]:
                    row_errors.append("No supported measurement is present.")
                if row_errors:
                    invalid.append({"row": row_number, "year": period, "errors": row_errors})
                else:
                    valid.append(result)
        # Coarse and granular rows cannot be summed together in the same file.
        grain = {}
        for row in valid:
            key = (row["state"], row["year"])
            grain.setdefault(key, set()).add(bool(row["district"]))
        mixed = {key for key, values in grain.items() if len(values) > 1}
        key_counts = Counter((row['state'], row['district'], row['year']) for row in valid)
        filtered = []
        for row in valid:
            key = (row["state"], row["district"], row["year"])
            if (row["state"], row["year"]) in mixed or key_counts[key] > 1:
                invalid.append({"row": row["original_row"], "errors": ["Overlapping geographic totals or duplicate state/district/period record; split or aggregate the source explicitly."]})
            else:
                filtered.append(row)
        valid = filtered
    report = {
        "original_rows": len(frame), "valid_rows": len(valid), "invalid_rows": len(invalid), "duplicate_rows": duplicate_rows,
        "missing_values": {c: int(frame[c].apply(is_missing).sum()) for c in frame.columns}, "columns_mapped": len(mapped),
        "columns_requiring_review": [m["column"] for m in mappings if m.get("requires_review") or (m.get("field") in MONEY and not m.get("unit"))],
        "transformations": ["Trim whitespace", "Preserve missing values as null", "Normalize financial years and state names", "Quarantine invalid and overlapping rows", "Convert confirmed financial units to INR"] + (["Unpivot year-suffixed measurements"] if wide else []),
        "errors": errors, "warnings": (["Invalid records will be excluded from import."] if invalid else []) + (["Duplicate source rows were excluded."] if duplicate_rows else []),
        "processing_ms": round((time.perf_counter() - started) * 1000, 2),
    }
    return {"report": report, "preview": valid[:50], "invalid": invalid[:100], "mappings": mappings, "records": valid}
