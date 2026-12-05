"""Rules return evidence and an investigation prompt, never a causal policy claim."""
from collections import defaultdict
from sqlalchemy import func
from ...config import settings
from ...models import Dataset, FinancialRecord as R, Location, MetricDefinition, Scheme, SchemeMetric
from .queries import SUMS, number, scope, totals


def recommendations(db, **filters):
    query = scope(db, **filters)
    groups = query.with_entities(R.scheme_id, Scheme.name, Location.state, R.year, *SUMS, func.min(Dataset.id), func.min(Dataset.source_url)).group_by(R.scheme_id, Scheme.name, Location.state, R.year).all()
    findings, history, utilization = [], defaultdict(list), defaultdict(list)
    source_map = defaultdict(list)
    for sid, state, year, dataset_id, name, url in query.with_entities(R.scheme_id, Location.state, R.year, Dataset.id, Dataset.name, Dataset.source_url).distinct():
        source_map[(sid, state, year)].append(dict(dataset_id=dataset_id, name=name, url=url))

    def add(issue, row, evidence, suggestion, severity='medium', related_rows=None):
        contributing = {}
        for item in [row] + (related_rows or []):
            for source in source_map[(item[0], item[2], item[3])]:
                contributing[source['dataset_id']] = source
        sources = sorted(contributing.values(), key=lambda s: s['dataset_id'])
        findings.append(dict(id=f'{issue}-{len(findings)}', severity=severity, issue=issue, scheme=row[1], state=row[2], year=row[3],
                             evidence=evidence, recommendation=suggestion, dataset_id=sources[0]['dataset_id'], source_url=sources[0]['url'], sources=sources))

    for row in groups:
        values = totals(row[4:10])
        rate, gap = values['utilization'], values['gap']
        history[(row[0], row[2])].append((row[3], values['expenditure'], row))
        if rate is not None:
            utilization[(row[0], row[3])].append((rate, row))
            if rate < settings.low_utilization_threshold:
                add('Low fund utilization', row, f'Comparable expenditure is {rate:.2f}% of allocation; review threshold is {settings.low_utilization_threshold:g}%.',
                    'Review release timing, implementation schedules and reporting completeness before drawing conclusions.', 'high' if rate < settings.low_utilization_threshold / 2 else 'medium')
            paired_allocation = number(row[8])
            if gap and paired_allocation and gap / paired_allocation > settings.large_gap_threshold:
                add('Allocation–expenditure gap', row, f'Comparable allocation exceeds expenditure by INR {gap:,.2f}.',
                    'Reconcile outstanding commitments and the reporting cut-off with the source authority.')
    for values in history.values():
        values.sort(key=lambda x: x[0])
        for previous, current in zip(values, values[1:]):
            # Only compare consecutive fiscal start years, not a gap in reporting.
            if previous[1] and current[1] is not None and len(current[0]) == len(previous[0]) and int(current[0][:4]) - int(previous[0][:4]) == 1:
                change = (current[1] - previous[1]) / previous[1]
                if abs(change) > settings.unusual_change_threshold:
                    add('Unusual expenditure change', current[2], f'Expenditure changed {change * 100:+.2f}% from {previous[0]} (INR {previous[1]:,.2f}) to INR {current[1]:,.2f}.',
                        'Check changes in coverage, source definitions and reporting periods before interpreting the movement.', related_rows=[previous[2]])
    for values in utilization.values():
        if len(values) >= 3:
            low, high = min(values, key=lambda x: x[0]), max(values, key=lambda x: x[0])
            spread = high[0] - low[0]
            if spread > settings.regional_disparity_threshold:
                add('Regional utilization disparity', low[1], f'Utilization spread is {spread:.2f} percentage points across {len(values)} states; {low[1][2]} {low[0]:.2f}%, {high[1][2]} {high[0]:.2f}%.',
                    'Compare state reporting schedules, local delivery constraints and allocation definitions.', related_rows=[v[1] for v in values])
    metric_rows = query.join(SchemeMetric, SchemeMetric.record_id == R.id).join(MetricDefinition, SchemeMetric.metric_definition_id == MetricDefinition.id).with_entities(
        R.scheme_id, Location.state, R.year, MetricDefinition.name, MetricDefinition.unit, MetricDefinition.aggregation, func.avg(SchemeMetric.value), func.sum(SchemeMetric.value)).group_by(
            R.scheme_id, Location.state, R.year, MetricDefinition.id, MetricDefinition.name, MetricDefinition.unit, MetricDefinition.aggregation).all()
    metric_history = defaultdict(list)
    groups_with_metrics = set()
    for sid, state, year, name, unit, aggregation, mean, total in metric_rows:
        groups_with_metrics.add((sid, state, year))
        metric_history[(sid, state, name, unit)].append((year, mean if aggregation == 'mean' else total))
    group_lookup = {(r[0], r[2], r[3]): r for r in groups}
    for (sid, state, name, unit), values in metric_history.items():
        values.sort()
        for prev, cur in zip(values, values[1:]):
            if prev[1] > 0 and len(cur[0]) == len(prev[0]) and int(cur[0][:4]) - int(prev[0][:4]) == 1 and cur[1] < prev[1] * (1 - settings.unusual_change_threshold):
                add('Declining performance indicator', group_lookup[(sid, state, cur[0])], f'{name}: {number(prev[1])} {unit} in {prev[0]}, {number(cur[1])} {unit} in {cur[0]}.',
                    'Check metric definitions and whether these are annual flows or cumulative snapshots before assessing performance.', related_rows=[group_lookup[(sid, state, prev[0])]])
    for row in groups:
        if (row[0], row[2], row[3]) not in groups_with_metrics:
            add('Insufficient performance data', row, 'No scheme-specific performance indicator accompanies these financial records.',
                'Obtain a comparable outcome indicator before assessing delivery effectiveness.', 'info')
    return sorted(findings, key=lambda f: {'high': 0, 'medium': 1, 'info': 2}[f['severity']])
