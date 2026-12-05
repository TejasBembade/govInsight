"""Small CSV workspace: private uploads, transparent summaries and deterministic evidence."""
import csv
import hmac
import io
import math
import re
from pathlib import Path

import pandas as pd
from fastapi import HTTPException

from ..config import ROOT, settings
from ..models import Submission
from .ingestion.engine import MONEY, detect_unit, identify_scheme, is_missing, normalize, propose_mappings

SAMPLES = {
    'sample:mgnrega': {'name': 'MGNREGA', 'scheme': 'MGNREGA', 'filename': 'synthetic_mgnrega.csv',
                       'description': 'Synthetic employment programme data: funding and person-days generated.'},
    'sample:pmay': {'name': 'PMAY', 'scheme': 'PMAY', 'filename': 'synthetic_pmay.csv',
                   'description': 'Synthetic housing programme data: funding and houses constructed.'},
    'sample:jjm': {'name': 'Jal Jeevan Mission', 'scheme': 'Jal Jeevan Mission', 'filename': 'synthetic_jjm.csv',
                  'description': 'Synthetic water programme data: funding and tap connections.'},
}
SENSITIVE = re.compile(r'email|phone|mobile|aadhaar|aadhar|account|address|beneficiary.?name|person.?name', re.I)


def read_csv(path):
    """Strict UTF-8 parsing prevents Pandas silently treating extra fields as an index."""
    path = Path(path)
    if path.suffix.lower() != '.csv':
        raise HTTPException(422, 'This workspace accepts CSV files only.')
    try:
        if path.stat().st_size > settings.max_upload_bytes:
            raise HTTPException(413, 'CSV exceeds the upload size limit.')
        data = path.read_bytes()
        if b'\0' in data:
            raise ValueError('Binary content is not a CSV file.')
        reader = csv.reader(io.StringIO(data.decode('utf-8-sig')), strict=True)
        header = [str(value).strip() for value in next(reader, [])]
        if not header or not all(header) or len(header) != len(set(header)):
            raise ValueError('Column headings must be nonempty and unique.')
        if len(header) > 150 or any(len(c) > 255 for c in header):
            raise ValueError('Use at most 150 columns with headings up to 255 characters.')
        rows = []
        for row in reader:
            if not row:
                continue
            if len(row) != len(header):
                raise ValueError(f'CSV row {reader.line_num} has a different number of fields from the header.')
            rows.append(row)
            if len(rows) > settings.max_rows:
                raise ValueError(f'CSV exceeds the {settings.max_rows:,}-row limit.')
        if not rows:
            raise ValueError('CSV has no data rows.')
        return pd.DataFrame(rows, columns=header, dtype=str)
    except FileNotFoundError:
        raise HTTPException(404, 'The CSV file is no longer available.')
    except (UnicodeDecodeError, csv.Error, ValueError) as exc:
        raise HTTPException(422, f'Cannot read CSV: {str(exc)[:200]}')
    except OSError:
        raise HTTPException(422, 'Cannot read the CSV file.')


def resolve_dataset(db, dataset_id, tracking_token=None):
    """Resolve fixed examples or an owner's token; never accept a path from a request."""
    if dataset_id in SAMPLES:
        info = SAMPLES[dataset_id]
        frame = read_csv(ROOT / 'data' / 'samples' / info['filename'])
        return frame, dict(info, id=dataset_id, is_demo=True, row_count=len(frame), column_count=len(frame.columns))
    if not isinstance(dataset_id, str) or not re.fullmatch(r'submission:[a-f0-9]{32}', dataset_id):
        raise HTTPException(404, 'Choose an available dataset.')
    item = db.get(Submission, dataset_id.split(':', 1)[1])
    # Same error for missing submissions and invalid tokens prevents ID probing.
    if item is None or not hmac.compare_digest(str(tracking_token or ''), item.tracking_token):
        raise HTTPException(403, 'The private access token for this uploaded CSV is missing or invalid.')
    frame = read_csv(item.file_path)
    identity = item.identification_json or {}
    scheme = identity.get('suggested_name') or 'Not identified'
    return frame, dict(id=dataset_id, name=item.filename, filename=item.filename, scheme=scheme, is_demo=False,
                       row_count=len(frame), column_count=len(frame.columns), description='Your uploaded CSV. Private analysis; not published or independently verified.')


def catalog():
    result = []
    for dataset_id, info in SAMPLES.items():
        frame = read_csv(ROOT / 'data' / 'samples' / info['filename'])
        result.append(dict(info, id=dataset_id, is_demo=True, row_count=len(frame), column_count=len(frame.columns)))
    return result


def _parse_value(value, factor, financial, unit):
    if is_missing(value):
        return None
    text = str(value).strip()
    embedded = detect_unit(text)
    if financial and unit == 'INR' and embedded and factor != {'INR': 1, 'lakh': 100000, 'crore': 10000000}[embedded]:
        return None
    text = re.sub(r'(?:₹|\bINR\b|\bRs\.?|\brupees?\b|\bcrores?\b|\blakhs?\b|\blacs?\b|%)', '', text, flags=re.I).strip().replace(',', '')
    if re.fullmatch(r'\(.*\)', text):
        text = '-' + text[1:-1]
    try:
        value = float(text) * factor
    except (ValueError, TypeError, OverflowError):
        return None
    if not math.isfinite(value) or abs(value) >= 1e22:
        return None
    if financial and value < 0:
        return None
    if unit == 'percent' and not 0 <= value <= 100:
        return None
    return value


def numeric_columns(frame):
    """Return numeric evidence without imputation; monetary factors require explicit headings."""
    result, info = pd.DataFrame(index=frame.index), {}
    mappings = {m['column']: m for m in propose_mappings(frame.columns)}
    for column in frame.columns:
        mapping = mappings[column]
        field = mapping['field']
        if field in {'state', 'district', 'year'}:
            continue
        clean = normalize(column)
        financial = field in MONEY or bool(re.search(r'\b(amount|cost|salary|payment|revenue|funds|funding)\b', clean))
        money_unit = detect_unit(column) if financial else None
        percent = ('%' in column or bool(re.search(r'\bpercent(?:age)?\b', clean)) or
                   any('%' in str(v) for v in frame[column].head(100) if not is_missing(v)))
        unit = 'INR' if money_unit else 'unspecified' if financial else 'percent' if percent else mapping.get('unit')
        factor = {'INR': 1, 'lakh': 100000, 'crore': 10000000}.get(money_unit, 1)
        series = frame[column].map(lambda value: _parse_value(value, factor, financial, unit)).astype(float)
        missing = int(frame[column].map(is_missing).sum())
        present = len(frame) - missing
        valid = int(series.notna().sum())
        known_measure = financial or field in {'metric', 'beneficiaries'} or percent
        if not known_measure and (not valid or valid / max(1, present) < .6):
            continue
        if SENSITIVE.search(column) or re.search(r'\b(id|code|pin|pincode|serial|sr no)\b', clean):
            # Identifiers can contain digits but are dimensions rather than additive measures.
            continue
        aggregation = 'mean' if percent else mapping.get('aggregation', 'sum')
        result[column] = series
        info[column] = dict(unit=unit, financial=financial, missing=missing, invalid=present - valid,
                            field=field, metric_name=mapping.get('metric_name'), aggregation=aggregation)
    return result, info


def _number(value):
    return round(float(value), 2) if value is not None and pd.notna(value) else None


def _sum(series):
    return _number(series.sum(min_count=1))


def _financial(frame, numeric, info):
    fields = {}
    for field in MONEY:
        matches = [c for c, values in info.items() if values['field'] == field and values['unit'] == 'INR']
        if len(matches) == 1:
            fields[field] = matches[0]
    if not fields:
        return None, None, fields
    pair = pd.Series(False, index=frame.index)
    if 'allocation' in fields and 'expenditure' in fields:
        pair = (numeric[fields['allocation']] > 0) & numeric[fields['expenditure']].notna()
    paired_allocation = _sum(numeric.loc[pair, fields['allocation']]) if pair.any() else None
    paired_expenditure = _sum(numeric.loc[pair, fields['expenditure']]) if pair.any() else None
    financial = {field: _sum(numeric[column]) if (column := fields.get(field)) else None for field in MONEY}
    financial.update(unit='INR', comparable_rows=int(pair.sum()), paired_allocation=paired_allocation,
                     paired_expenditure=paired_expenditure, utilization=round(paired_expenditure / paired_allocation * 100, 2) if paired_allocation else None)
    return financial, pair, fields


def _group_finances(frame, numeric, info, fields, column, label):
    if column is None or not fields:
        return []
    labels = frame[column].map(lambda value: None if is_missing(value) else ' '.join(str(value).split()))
    result = []
    for name in sorted(labels.dropna().unique()):
        mask = labels == name
        finance, _, _ = _financial(frame.loc[mask], numeric.loc[mask], info)
        result.append({label: str(name), **(finance or {})})
    return result


def _merge_finance_groups(reviews, key, label):
    groups = {}
    for review in reviews:
        for row in review[key]:
            group = groups.setdefault(row[label], {label: row[label], **{f: None for f in MONEY}, 'paired_allocation': None, 'paired_expenditure': None})
            for field in MONEY | {'paired_allocation', 'paired_expenditure'}:
                value = row.get(field)
                if value is not None:
                    group[field] = (group[field] or 0) + value
    for row in groups.values():
        denominator = row.pop('paired_allocation')
        numerator = row.pop('paired_expenditure')
        row['utilization'] = round(numerator / denominator * 100, 2) if denominator else None
    return sorted(groups.values(), key=lambda row: row[label])


def review_frame(frame, metadata):
    """Summaries and recommendations use local CSV evidence, including explicit quality limits."""
    missing = frame.apply(lambda values: values.map(is_missing))
    duplicate_rows = int(frame.duplicated().sum())
    keep = ~frame.duplicated()
    analysis = frame.loc[keep]
    numeric_all, info = numeric_columns(frame)
    numeric = numeric_all.loc[keep]
    mappings = propose_mappings(frame.columns)
    dimensions = {field: next((m['column'] for m in mappings if m['field'] == field), None) for field in ['state', 'year']}
    issues = []
    missing_cells = int(missing.to_numpy().sum())
    if missing_cells:
        issues.append(f'{missing_cells:,} missing cells are preserved as missing, not replaced with zeros.')
    if duplicate_rows:
        issues.append(f'{duplicate_rows:,} exact duplicate rows are excluded from calculated totals.')
    invalid = sum(values['invalid'] for values in info.values())
    if invalid:
        issues.append(f'{invalid:,} invalid numeric values are excluded from numerical calculations.')
    unspecified = [c for c, values in info.items() if values['financial'] and values['unit'] == 'unspecified']
    if unspecified:
        issues.append('Financial units are not specified for: ' + ', '.join(unspecified[:5]) + '. Values remain in source units; no INR conversion is assumed.')
    for field in MONEY:
        matches = [c for c, values in info.items() if values['field'] == field]
        if len(matches) > 1:
            issues.append(f'Multiple columns describe {field}; the financial KPI is unavailable until their meanings are reconciled.')
    columns, metrics, numeric_summary = [], [], []
    for column in frame.columns:
        item = {'name': column, 'type': 'number' if column in info else 'text', 'missing': int(missing[column].sum())}
        if column in info:
            values = numeric[column]
            descriptor = info[column]
            item.update(unit=descriptor['unit'], min=_number(values.min()), max=_number(values.max()),
                        mean=_number(values.mean()), sum=_sum(values) if descriptor['unit'] != 'percent' else None,
                        count=int(values.notna().sum()), invalid=descriptor['invalid'])
            numeric_summary.append(dict(column=column, sum=item['sum'], mean=item['mean'], unit=descriptor['unit']))
            if not descriptor['financial']:
                aggregation = descriptor['aggregation']
                # Counts are additive only within the chosen file's annual reporting definition.
                metric_values = values
                cumulative = any(word in normalize(metadata['filename'] + ' ' + metadata.get('description', '')).split() for word in ['cumulative', 'snapshot'])
                if cumulative and dimensions['year'] and descriptor['unit'] != 'percent':
                    metric_values = values.loc[analysis[dimensions['year']] == analysis[dimensions['year']].max()]
                    aggregation = 'latest'
                metrics.append(dict(name=descriptor['metric_name'] or column, unit=descriptor['unit'] or 'source units',
                                    value=_number(metric_values.mean()) if aggregation == 'mean' else _sum(metric_values), aggregation=aggregation))
        columns.append(item)
    financial, _, fields = _financial(analysis, numeric, info)
    by_state = _group_finances(analysis, numeric, info, fields, dimensions['state'], 'state')
    trend = _group_finances(analysis, numeric, info, fields, dimensions['year'], 'year')
    categories = []
    text_columns = [c for c in frame.columns if c not in info]
    for column in text_columns:
        if SENSITIVE.search(column):
            continue
        values = analysis.loc[~analysis[column].map(is_missing), column].astype(str).str.strip()
        if not values.empty and values.nunique() <= 40 and values.str.len().max() <= 100:
            counts = values.value_counts().head(8)
            categories.append({'column': column, 'values': [{'label': str(name), 'count': int(count)} for name, count in counts.items()]})
        if len(categories) >= 4:
            break
    suggestions = []
    def add(title, detail, evidence, priority='medium'):
        suggestions.append(dict(title=title, detail=detail, evidence=evidence, priority=priority))
    if missing_cells:
        affected = [c for c in frame.columns if missing[c].any()]
        add('Complete missing entries', 'Check the original source for missing values. Keep unavailable amounts blank instead of inventing replacements.',
            f'{missing_cells:,} missing cells across {len(affected)} columns: ' + ', '.join(affected[:4]))
    if duplicate_rows:
        add('Check repeated records', 'Confirm whether repeated rows are accidental. The review excludes exact duplicates from totals but keeps the original CSV unchanged.', f'{duplicate_rows:,} exact duplicate rows.')
    if invalid:
        add('Correct invalid numbers', 'Review numeric text, negative financial values and nonfinite amounts before relying on totals.', f'{invalid:,} nonmissing values could not be used in numerical calculations.', 'high')
    if unspecified:
        add('Specify financial units', 'Add INR, lakh or crore to the relevant column headings, based on the original source. Upload the corrected CSV to enable comparable financial KPIs.', ', '.join(unspecified[:5]), 'high')
    if financial and financial['utilization'] is not None:
        rate = financial['utilization']
        if rate < settings.low_utilization_threshold:
            add('Review low fund utilization', 'Check reporting completeness, release timing and delivery schedules. This ratio alone does not establish poor performance.',
                f'{rate:.2f}% utilization across {financial["comparable_rows"]} comparable rows; configured review threshold {settings.low_utilization_threshold:g}%.')
        elif rate > 100:
            add('Reconcile expenditure above allocation', 'Check prior-year balances, allocation definitions and reporting cut-offs before interpreting this ratio.', f'Expenditure is {rate:.2f}% of comparable allocation.')
        if by_state:
            rates = [row for row in by_state if row.get('utilization') is not None]
            if len(rates) >= 2:
                low, high = min(rates, key=lambda r: r['utilization']), max(rates, key=lambda r: r['utilization'])
                spread = high['utilization'] - low['utilization']
                if spread > settings.regional_disparity_threshold:
                    add('Compare regional utilization', 'Compare reporting dates and local implementation conditions for these regions.', f'{low["state"]}: {low["utilization"]:.2f}%; {high["state"]}: {high["utilization"]:.2f}%; spread {spread:.2f} percentage points.')
    elif financial:
        add('Add comparable allocation and expenditure', 'A utilization percentage needs known expenditure and positive allocation in the same rows, with explicit matching monetary units.', 'Comparable financial pairs: 0.')
    if not suggestions:
        add('Ready for exploration', 'The basic CSV checks found no missing cells, repeated rows or invalid numeric values. Ask the assistant about totals, trends or comparisons, and verify the original reporting definitions.',
            f'{len(frame):,} rows and {len(frame.columns)} columns checked.', 'low')
    period_values = [v for v in analysis[dimensions['year']].drop_duplicates() if not is_missing(v)] if dimensions['year'] else []
    region_count = len({v for v in analysis[dimensions['state']] if not is_missing(v)}) if dimensions['state'] else 0
    summary = f'{metadata["name"]} contains {len(frame):,} rows and {len(frame.columns)} columns.'
    if region_count:
        summary += f' It covers {region_count} regions'
        if period_values:
            summary += ' across ' + ', '.join(str(v) for v in period_values[:4])
        summary += '.'
    elif period_values:
        summary += ' Reporting periods: ' + ', '.join(str(v) for v in period_values[:4]) + '.'
    if financial and financial['utilization'] is not None:
        summary += f' Comparable fund utilization is {financial["utilization"]:.2f}%.'
    summary += ' Exact duplicate rows are excluded from calculations.' if duplicate_rows else ' Missing values are never filled with invented numbers.'
    if metadata['is_demo']:
        summary += ' All values in this example are synthetic.'
    return dict(dataset=metadata, quality=dict(missing_cells=missing_cells, duplicate_rows=duplicate_rows,
                complete_rows=int((~missing.any(axis=1)).sum()), analyzed_rows=len(analysis), invalid_numeric_values=invalid, issues=issues),
                columns=columns, preview=frame.head(8).to_dict('records'), summary=summary, financial=financial,
                by_state=by_state, trend=trend, metrics=metrics, suggestions=suggestions, categories=categories,
                numeric_summary=numeric_summary,
                calculation_note='Calculations exclude exact duplicate rows and invalid/missing numeric values. Utilization uses only matched known expenditure and positive allocation, in INR.')


def review_dataset(db, dataset_id, tracking_token=None):
    frame, metadata = resolve_dataset(db, dataset_id, tracking_token)
    return review_frame(frame, metadata)


def overview_dataset(db, dataset_id, tracking_token=None):
    ids = list(SAMPLES) if dataset_id == 'all-examples' else [dataset_id]
    reviews = [review_dataset(db, item, tracking_token) for item in ids]
    finances = [review['financial'] for review in reviews if review['financial']]
    def total(field):
        values = [f[field] for f in finances if f.get(field) is not None]
        return round(sum(values), 2) if values else None
    allocation, expenditure = total('paired_allocation'), total('paired_expenditure')
    examples = all(review['dataset']['is_demo'] for review in reviews)
    return dict(datasets=len(reviews), rows=sum(r['dataset']['row_count'] for r in reviews),
                columns=sum(r['dataset']['column_count'] for r in reviews), allocation=total('allocation'), expenditure=total('expenditure'),
                released=total('released'), sanctioned=total('sanctioned'), utilization=round(expenditure / allocation * 100, 2) if allocation else None,
                by_dataset=[dict(name=r['dataset']['name'], rows=r['dataset']['row_count'], **(r['financial'] or {})) for r in reviews],
                by_state=_merge_finance_groups(reviews, 'by_state', 'state'), trend=_merge_finance_groups(reviews, 'trend', 'year'),
                metrics=[dict(metric, dataset=r['dataset']['name']) for r in reviews for metric in r['metrics']],
                quality=dict(missing_cells=sum(r['quality']['missing_cells'] for r in reviews), duplicate_rows=sum(r['quality']['duplicate_rows'] for r in reviews)),
                selected_name='All three examples' if dataset_id == 'all-examples' else reviews[0]['dataset']['name'], is_demo=examples,
                scope_note='Synthetic example data. These figures are not official government statistics.' if examples else 'Private analysis of your uploaded CSV. Not published or independently verified.',
                numeric_summary=reviews[0]['numeric_summary'] if len(reviews) == 1 else [], categories=reviews[0]['categories'] if len(reviews) == 1 else [])
