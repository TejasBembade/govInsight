// Fixed, locally calculated recommendations. CSV text is never executed or sent
// to an LLM here. Missing evidence produces fewer cards, never invented findings.
const total = (values) => {
  const known = values.filter((v) => v != null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};
const number = (value) =>
  value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const money = (value) =>
  value >= 1e7
    ? `INR ${number(value / 1e7)} crore`
    : value >= 1e5
      ? `INR ${number(value / 1e5)} lakh`
      : `INR ${number(value)}`;
const percent = (value) => `${value.toFixed(2)}%`;

export function buildSuggestions({
  frame,
  numeric,
  indexes,
  columns,
  financial,
  byState,
  metrics,
  stateColumn,
  yearColumn,
  snapshot,
  isMissing,
  quality,
  config,
}) {
  const suggestions = [];
  const add = (
    title,
    detail,
    evidence,
    action,
    category,
    priority = "medium",
  ) =>
    suggestions.push({ title, detail, evidence, action, category, priority });
  const { missingCells, duplicateRows, invalid, unspecified } = quality;
  if (missingCells)
    add(
      "Complete missing entries",
      "Missing values can hide funding and delivery gaps; they are preserved rather than treated as zero.",
      `${missingCells} missing cells: ${columns
        .filter((c) => c.missing)
        .map((c) => c.name)
        .join(", ")}.`,
      "Check the original source and complete only values it supports. Keep unavailable amounts blank.",
      "Data quality",
    );
  if (duplicateRows)
    add(
      "Check repeated records",
      "Exact duplicates are excluded from totals; the original CSV is unchanged.",
      `${duplicateRows} exact duplicate rows.`,
      "Confirm whether each repeat is accidental before correcting the source CSV.",
      "Data quality",
    );
  if (invalid)
    add(
      "Correct invalid numbers",
      "Malformed numbers, negative financial values and nonfinite amounts are excluded from calculations.",
      `${invalid} numeric values are unusable.`,
      "Reconcile the flagged numeric columns with the original source before relying on totals.",
      "Data quality",
      "high",
    );
  if (unspecified.length)
    add(
      "Specify financial units",
      "These financial headings do not specify units, so no INR conversion or spending ratio is assumed.",
      unspecified.join(", "),
      "Use the source definition to add INR, lakh or crore to each relevant heading, then upload the corrected CSV.",
      "Data quality",
      "high",
    );

  const columnFor = (field) => {
    const found = [...numeric.info].filter(
      ([, v]) => v.field === field && v.unit === "INR",
    );
    return found.length === 1 ? found[0][0] : null;
  };
  const allocation = columnFor("allocation"),
    expenditure = columnFor("expenditure"),
    released = columnFor("released");
  const value = (column, i) => (column ? numeric.values.get(column)[i] : null);
  const matched = indexes.filter(
    (i) => value(allocation, i) > 0 && value(expenditure, i) != null,
  );
  const regions = byState.filter((r) => r.utilization != null);
  const low = regions
    .filter((r) => r.utilization < config.lowUtilization)
    .sort((a, b) => b.paired_allocation - a.paired_allocation);
  const budgets = regions.map((r) => r.paired_allocation).sort((a, b) => a - b);
  const medianBudget = budgets.length
    ? budgets[Math.floor(budgets.length / 2)]
    : null;
  const focus = low.find((r) => r.paired_allocation >= medianBudget) || low[0];
  const scope = yearColumn
    ? snapshot
      ? "in the latest recorded snapshot"
      : "across the recorded periods"
    : "in the selected CSV";

  if (
    financial?.utilization != null &&
    financial.utilization < config.lowUtilization
  )
    add(
      "Review low fund utilization",
      "Recorded expenditure is low relative to matched allocation. The ratio alone does not explain the cause.",
      `${percent(financial.utilization)} across ${financial.comparable_rows} comparable rows; allocation ${money(financial.paired_allocation)}, expenditure ${money(financial.paired_expenditure)}.`,
      "Check reporting completeness, release timing, approvals and delivery schedules before choosing a remedy.",
      "Utilization",
      "high",
    );
  if (focus) {
    const large =
      budgets.length >= 2 && focus.paired_allocation >= medianBudget;
    add(
      large
        ? `Prioritize ${focus.state}'s large underused budget`
        : `Review low utilization in ${focus.state}`,
      `${focus.state} records ${percent(focus.utilization)} utilization ${scope}${large ? " with allocation in the upper half of the comparable regional budgets" : ""}.`,
      `Matched allocation ${money(focus.paired_allocation)}; expenditure ${money(focus.paired_expenditure)}; low-utilization check below ${percent(config.lowUtilization)}.`,
      "Review local approvals, staffing, procurement and reporting with the delivery team; assign an owner to the confirmed bottleneck.",
      "Utilization",
      "high",
    );
    add(
      `Check awareness and application barriers in ${focus.state}`,
      "Low utilization is a signal to investigate, not evidence of low awareness. Delayed releases or implementation can produce the same pattern.",
      `${focus.state}: ${percent(focus.utilization)} utilization on ${money(focus.paired_allocation)} matched allocation ${scope}. The spending ratio alone does not establish an awareness rate.`,
      "Survey eligible residents and frontline staff about scheme knowledge, eligibility, documents and application drop-offs. Test local-language outreach or help camps only where that evidence supports them.",
      "Outreach",
    );
  }
  if (
    financial?.utilization > 100 ||
    regions.some((r) => r.utilization > 100)
  ) {
    const above = regions.find((r) => r.utilization > 100);
    add(
      "Reconcile expenditure above allocation",
      "Recorded expenditure exceeds matched allocation; prior balances or reporting definitions may explain the difference.",
      above
        ? `${above.state}: ${percent(above.utilization)} utilization.`
        : `${percent(financial.utilization)} utilization.`,
      "Check carried-forward balances, revised allocations and reporting cut-offs before assessing performance.",
      "Data quality",
      "high",
    );
  }
  if (matched.length) {
    const gaps = regions
      .map((r) => ({ ...r, gap: r.paired_allocation - r.paired_expenditure }))
      .filter((r) => r.gap > 0)
      .sort((a, b) => b.gap - a.gap);
    const gap =
      gaps[0] ||
      (financial.paired_allocation > financial.paired_expenditure
        ? {
            state: "Selected records",
            gap: financial.paired_allocation - financial.paired_expenditure,
            paired_allocation: financial.paired_allocation,
            paired_expenditure: financial.paired_expenditure,
          }
        : null);
    if (gap)
      add(
        `Turn ${gap.state === "Selected records" ? "the spending" : `${gap.state}'s spending`} gap into a delivery plan`,
        "Allocation not yet recorded as expenditure identifies work to reconcile and schedule. It is not a verified available cash balance.",
        `${gap.state}: ${money(gap.paired_allocation)} allocation − ${money(gap.paired_expenditure)} expenditure = ${money(gap.gap)} ${scope}.`,
        "Confirm usable releases and pending commitments, then set dated approval, procurement and delivery milestones for feasible work. Review progress before requesting more funds.",
        "Delivery",
      );
  } else if (financial)
    add(
      "Add comparable allocation and expenditure",
      "Utilization needs positive allocation and known expenditure in the same rows, with explicit matching units.",
      "Comparable pairs: 0.",
      "Add the missing allocation or expenditure from the original source, with matching periods and INR/lakh/crore headings.",
      "Reporting",
    );

  const rates = [...regions].sort((a, b) => a.utilization - b.utilization);
  if (
    rates.length >= 2 &&
    rates.at(-1).utilization - rates[0].utilization > config.disparityThreshold
  ) {
    const bottom = rates[0],
      top = rates.at(-1);
    add(
      "Compare regional utilization",
      `The recorded utilization gap between ${bottom.state} and ${top.state} is ${number(top.utilization - bottom.utilization)} percentage points. A higher ratio alone does not establish better outcomes.`,
      `${bottom.state}: ${percent(bottom.utilization)}; ${top.state}: ${percent(top.utilization)} ${scope}.`,
      "First align reporting dates and programme mix, then compare approval turnaround, staffing and delivery practices. Trial a relevant practice in the lower-utilization region and measure the result.",
      "Regional comparison",
    );
  }

  // Release and expenditure comparisons always use the same known rows.
  const releasePairs =
    released && expenditure
      ? indexes.filter(
          (i) =>
            value(released, i) != null &&
            value(released, i) >= 0 &&
            value(expenditure, i) != null,
        )
      : [];
  if (releasePairs.length) {
    const releaseTotal = total(releasePairs.map((i) => value(released, i))),
      spent = total(releasePairs.map((i) => value(expenditure, i))),
      gap = releaseTotal - spent;
    if (gap > 0)
      add(
        "Check released funds awaiting expenditure",
        "Known releases exceed recorded expenditure on matched rows. The difference may include pending work or reporting lag; it is not a verified cash balance.",
        `${money(releaseTotal)} released − ${money(spent)} expenditure = ${money(gap)} across ${releasePairs.length} comparable rows.`,
        "Reconcile release dates, treasury receipt, commitments and pending bills. Resolve confirmed payment or execution delays before treating this as an outreach problem.",
        "Fund flow",
        "high",
      );
    else if (gap < 0)
      add(
        "Reconcile expenditure above recorded releases",
        "Expenditure exceeds releases on the same rows; opening balances or unmatched reporting dates may explain this.",
        `${money(spent)} expenditure versus ${money(releaseTotal)} released across ${releasePairs.length} matched rows.`,
        "Check opening balances and reporting periods before drawing conclusions about fund availability.",
        "Fund flow",
        "high",
      );
  } else if (matched.length)
    add(
      "Track fund releases before diagnosing delays",
      "Allocation and expenditure are available, but comparable releases are not. The CSV cannot show whether money reached the implementing agency on time.",
      `${matched.length} matched allocation/expenditure rows; 0 comparable release/expenditure rows.`,
      "Add source-backed release amounts and dates separately from allocation and sanction. Use them to distinguish a funding delay from a delivery delay.",
      "Fund flow",
    );

  // Only compare recognized annual/FY periods with matching regional coverage
  // and row counts. A changed sample can otherwise masquerade as progress.
  const periods = new Map();
  if (yearColumn && !snapshot) {
    for (const i of matched) {
      const text = String(frame.rows[i][yearColumn])
        .trim()
        .replace(/^FY\s*/i, "")
        .replace(/[–/]/g, "-");
      const match = /^((?:19|20)\d{2})(?:-((?:19|20)\d{2}|\d{2}))?$/.exec(text);
      if (!match) continue;
      if (
        match[2] &&
        Number(match[2]) !==
          (match[2].length === 4
            ? Number(match[1]) + 1
            : (Number(match[1]) + 1) % 100)
      )
        continue;
      const key = match[2] ? `${match[1]}-${match[2].slice(-2)}` : match[1];
      if (!periods.has(key)) periods.set(key, []);
      periods.get(key).push(i);
    }
  }
  const ordered = [...periods.keys()].sort();
  const coverage = (ids) => {
    const counts = new Map();
    for (const i of ids) {
      const state = stateColumn
        ? String(frame.rows[i][stateColumn]).trim()
        : "all records";
      counts.set(state, (counts.get(state) || 0) + 1);
    }
    return JSON.stringify([...counts].sort(([a], [b]) => a.localeCompare(b)));
  };
  const periodFinance = (ids) => {
    const allocated = total(ids.map((i) => value(allocation, i))),
      spent = total(ids.map((i) => value(expenditure, i)));
    return { allocated, spent, utilization: (100 * spent) / allocated };
  };
  const comparablePeriods =
    ordered.length >= 2 &&
    ordered.at(-1).length === ordered.at(-2).length &&
    coverage(periods.get(ordered.at(-1))) ===
      coverage(periods.get(ordered.at(-2)));
  if (comparablePeriods) {
    const previousYear = ordered.at(-2),
      latestYear = ordered.at(-1),
      before = periodFinance(periods.get(previousYear)),
      after = periodFinance(periods.get(latestYear)),
      growth = (100 * (after.allocated - before.allocated)) / before.allocated;
    if (growth > 0 && after.utilization <= before.utilization + 0.5)
      add(
        "Review budget growth against utilization",
        `Matched allocation grew ${percent(growth)}, while utilization ${after.utilization < before.utilization - 0.5 ? "fell" : "was broadly unchanged"}. Larger budgets may need a stronger implementation plan.`,
        `${previousYear}: allocation ${money(before.allocated)}, utilization ${percent(before.utilization)}; ${latestYear}: allocation ${money(after.allocated)}, utilization ${percent(after.utilization)}.`,
        "Confirm full and comparable reporting periods, then align staffing, procurement and project readiness with the larger budget before proposing further increases.",
        "Budget planning",
      );
    const persistent = regions.filter((region) =>
      ordered.every((period) => {
        const ids = periods
          .get(period)
          .filter(
            (i) => String(frame.rows[i][stateColumn]).trim() === region.state,
          );
        return (
          ids.length && periodFinance(ids).utilization < config.lowUtilization
        );
      }),
    );
    if (persistent.length)
      add(
        "Follow up on persistent low utilization",
        `${persistent.map((r) => r.state).join(", ")} stayed below the ${percent(config.lowUtilization)} utilization check in every recorded comparable period.`,
        persistent
          .map(
            (r) =>
              `${r.state}: ${ordered
                .map((period) => {
                  const ids = periods
                    .get(period)
                    .filter(
                      (i) =>
                        String(frame.rows[i][stateColumn]).trim() === r.state,
                    );
                  return `${period} ${percent(periodFinance(ids).utilization)}`;
                })
                .join(", ")}`,
          )
          .join("; ") + ".",
        "Assign a local action owner, record the verified bottleneck and review the next period against this baseline. Track both expenditure and completed outputs so spending alone is not the goal.",
        "Follow-up",
        "high",
      );
  }

  const outputs = [...numeric.info].filter(
    ([, v]) =>
      v.field === "metric" &&
      v.unit === "count" &&
      !/target|sanctioned/.test(v.metric_name),
  );
  const output = outputs[0];
  if (output) {
    const [outputColumn, descriptor] = output,
      outputName = descriptor.metric_name,
      outputMetric = metrics.find((m) => m.name === outputName);
    const outcomeEvidence = `${outputName}: ${outputMetric?.value == null ? "unavailable" : number(outputMetric.value)}${snapshot ? " in the latest snapshot" : " across analyzed rows"}.`;
    if (expenditure && stateColumn && !snapshot) {
      const costGroups = new Map();
      for (const i of indexes) {
        const count = value(outputColumn, i),
          spent = value(expenditure, i),
          state = String(frame.rows[i][stateColumn]).trim();
        if (
          count == null ||
          count <= 0 ||
          spent == null ||
          spent <= 0 ||
          isMissing(state)
        )
          continue;
        if (!costGroups.has(state))
          costGroups.set(state, { count: 0, spent: 0 });
        const group = costGroups.get(state);
        group.count += count;
        group.spent += spent;
      }
      const costs = [...costGroups]
        .map(([state, group]) => ({ state, cost: group.spent / group.count }))
        .sort((a, b) => a.cost - b.cost);
      if (costs.length >= 2 && costs.at(-1).cost / costs[0].cost >= 1.1)
        add(
          "Compare spending per delivered output",
          `Recorded spending per unit of ${outputName} differs between regions. This is a diagnostic comparison, not a finding of waste or efficiency.`,
          `${costs[0].state}: ${money(costs[0].cost)} per unit; ${costs.at(-1).state}: ${money(costs.at(-1).cost)} per unit of ${outputName}, using matched positive output/expenditure rows.`,
          "Check output definitions, work mix, local costs and reporting periods. Investigate unexplained differences before copying a practice or changing funding.",
          "Outcomes",
        );
    }
    const hasTargets = [...numeric.info].some(
      ([name, v]) => /\btargets?\b/i.test(name) && !v.financial,
    );
    if (!hasTargets)
      add(
        "Add delivery targets to measure completion",
        "The CSV records delivered outputs but has no numeric target column. Expenditure utilization cannot establish whether delivery goals were met.",
        `${outcomeEvidence} No numeric delivery target is available.`,
        `Add source-backed targets for ${outputName} by state and period, then compare actual delivery with targets alongside spending. Keep cumulative targets separate from annual flows.`,
        "Delivery targets",
      );
    const beneficiaryMeasure = [...numeric.info].some(
      ([name, v]) =>
        v.field === "beneficiaries" ||
        /eligible|coverage|population/i.test(name),
    );
    if (!beneficiaryMeasure)
      add(
        "Measure who is still being missed",
        "An output count does not show the share of eligible people or households reached. The CSV has no eligible-population or beneficiary-coverage measure.",
        outcomeEvidence,
        "Add source-backed eligible and served counts for the same geography and period. Calculate coverage and identify underserved groups before expanding or redirecting outreach.",
        "Coverage",
      );
  }

  if (!suggestions.length)
    add(
      "Ready for exploration",
      "The basic checks found no missing cells, repeated rows or invalid numbers. More specific recommendations need comparable funding, delivery or time-period evidence.",
      `${frame.rows.length} rows and ${frame.columns.length} columns checked.`,
      "Explore the available numeric summaries and categories, and verify source definitions before interpreting differences.",
      "Exploration",
      "low",
    );
  const priority = { high: 0, medium: 1, low: 2 };
  return suggestions
    .sort((a, b) => priority[a.priority] - priority[b.priority])
    .slice(0, 10);
}
