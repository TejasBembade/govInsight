"""Approved-data queries. Utilization uses only comparable allocation/expenditure pairs."""
import csv
import io
from fastapi import HTTPException
from sqlalchemy import case, func
from ...models import Dataset, FinancialRecord as R, Location, MetricDefinition, Scheme, SchemeMetric


def scope(db, mode='demo', scheme_id=None, state=None, year=None, category=None):
    if mode not in ('demo', 'official'):
        raise HTTPException(422, 'mode must be demo or official')
    query = db.query(R).join(Dataset, R.dataset_id == Dataset.id).join(Location, R.location_id == Location.id).join(Scheme, R.scheme_id == Scheme.id)
    query = query.filter(Dataset.active.is_(True), Dataset.is_demo.is_(mode == 'demo'))
    if scheme_id:
        query = query.filter(R.scheme_id.in_(scheme_id) if isinstance(scheme_id, (list, tuple)) else R.scheme_id == scheme_id)
    if state:
        query = query.filter(Location.state == state)
    if year:
        query = query.filter(R.year == year)
    if category:
        query = query.filter(Scheme.category == category)
    return query


def number(value):
    return round(float(value), 2) if value is not None else None


PAIR = (R.allocation > 0) & R.expenditure.isnot(None)
SUMS = [func.sum(R.allocation), func.sum(R.expenditure), func.sum(R.released), func.sum(R.sanctioned),
        func.sum(case((PAIR, R.allocation), else_=None)), func.sum(case((PAIR, R.expenditure), else_=None))]


def totals(values):
    allocation, expenditure, released, sanctioned, paired_allocation, paired_expenditure = [number(v) for v in values]
    return dict(allocation=allocation, expenditure=expenditure, released=released, sanctioned=sanctioned,
                utilization=round(100 * paired_expenditure / paired_allocation, 2) if paired_allocation else None,
                gap=round(paired_allocation - paired_expenditure, 2) if paired_allocation is not None else None)


def aggregate(query, column, label):
    rows = query.with_entities(column, *SUMS).group_by(column).order_by(column).all()
    return [{label: row[0], **totals(row[1:])} for row in rows]


def source_list(db, **filters):
    query = scope(db, **filters)
    rows = query.with_entities(Dataset.id, Dataset.name, Scheme.name, Dataset.source_url, Dataset.is_demo,
                               Dataset.created_at, func.count(R.id), func.min(R.year), func.max(R.year)).group_by(
                                   Dataset.id, Dataset.name, Scheme.name, Dataset.source_url, Dataset.is_demo, Dataset.created_at).all()
    return [dict(id=r[0], name=r[1], scheme=r[2], source_url=r[3], is_demo=r[4], created_at=r[5].isoformat(),
                 record_count=r[6], year=r[7] if r[7] == r[8] else f'{r[7]} to {r[8]}') for r in rows]


def record_dict(row):
    record, state, district, scheme, url = row
    return dict(id=record.id, scheme=scheme, state=state, district=district, year=record.year,
                allocation=number(record.allocation), expenditure=number(record.expenditure), released=number(record.released),
                sanctioned=number(record.sanctioned), beneficiaries=number(record.beneficiaries), dataset_id=record.dataset_id,
                source_url=url, original_row=record.original_row)


def records(query, limit=None):
    query = query.with_entities(R, Location.state, Location.district, Scheme.name, Dataset.source_url).order_by(R.year.desc(), Scheme.name, Location.state, Location.district)
    if limit:
        query = query.limit(limit)
    return [record_dict(row) for row in query.all()]


def metric_totals(query):
    rows = query.join(SchemeMetric, SchemeMetric.record_id == R.id).join(MetricDefinition, SchemeMetric.metric_definition_id == MetricDefinition.id).with_entities(
        R.scheme_id, Scheme.name, R.year, Location.id, MetricDefinition.name, MetricDefinition.unit, MetricDefinition.aggregation, SchemeMetric.value).all()
    groups = {}
    for scheme_id, scheme, year, location, name, unit, aggregation, value in rows:
        groups.setdefault((scheme_id, scheme, name, unit, aggregation), []).append((year, location, value))
    result = []
    for (sid, scheme, name, unit, aggregation), values in groups.items():
        period = None
        if aggregation == 'latest':
            period = max(v[0] for v in values)
            values = [v for v in values if v[0] == period]
        value = sum(v[2] for v in values)
        if aggregation == 'mean' or (aggregation == 'latest' and unit == 'percent'):
            value /= len(values)
        result.append(dict(scheme_id=sid, scheme=scheme, name=name, unit=unit, aggregation=aggregation, value=number(value), year=period))
    return result


def overview(db, **filters):
    query = scope(db, **filters)
    kpis = totals(query.with_entities(*SUMS).one())
    counts = query.with_entities(func.count(R.id), func.count(func.distinct(R.scheme_id)), func.count(func.distinct(Location.state)), func.count(func.distinct(R.year))).one()
    # People may appear in multiple schemes/periods; expose a count only within one scheme and one period.
    beneficiaries = query.with_entities(func.sum(R.beneficiaries)).scalar() if counts[1] == 1 and counts[3] == 1 else None
    kpis.update(records=counts[0], schemes=counts[1], states=counts[2], beneficiaries=number(beneficiaries))
    by_scheme = []
    for sid, name, *values in query.with_entities(R.scheme_id, Scheme.name, *SUMS).group_by(R.scheme_id, Scheme.name).order_by(Scheme.name).all():
        by_scheme.append(dict(scheme_id=sid, scheme=name, **totals(values)))
    return dict(kpis=kpis, by_state=aggregate(query, Location.state, 'state'), by_scheme=by_scheme,
                trend=aggregate(query, R.year, 'year'), metrics=metric_totals(query), records=records(query, 1000),
                sources=source_list(db, **filters),
                scope_note='Synthetic demonstration data — not government expenditure.' if filters.get('mode', 'demo') == 'demo' else 'Published administrator-reviewed records. Sources and reporting periods determine comparability.',
                calculation_note='INR; utilization and gap use rows with positive allocation and known expenditure. Tables show up to 1,000 rows; CSV includes all filtered rows. Beneficiaries shown only for a single scheme and period.')


def export_csv(db, **filters):
    output = io.StringIO()
    writer = csv.writer(output)
    fields = ['id', 'scheme', 'state', 'district', 'year', 'allocation', 'sanctioned', 'released', 'expenditure', 'beneficiaries', 'dataset_id', 'source_url', 'original_row']
    writer.writerow(fields)
    for row in records(scope(db, **filters)):
        # Spreadsheet formula injection protection for untrusted text fields.
        writer.writerow([("'" + str(row[f])) if isinstance(row[f], str) and row[f].startswith(('=', '+', '-', '@', '\t', '\r')) else row[f] for f in fields])
    return output.getvalue()
