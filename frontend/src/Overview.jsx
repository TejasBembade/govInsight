import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BarChart3,
  Database,
  FileSpreadsheet,
  IndianRupee,
  Percent,
  Table2,
} from "lucide-react";
import {
  Card,
  DatasetSelect,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  StatCards,
  Table,
} from "./components";
import { money, number, percent } from "./api";
import { useWorkspace } from "./context";
import { useResource } from "./useResource";

function FinanceTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <strong>{label}</strong>
      {payload.map((item) => (
        <p key={item.dataKey}>
          <span style={{ color: item.color }}>{item.name}</span>
          <b>{money(item.value)}</b>
        </p>
      ))}
    </div>
  );
}
export default function Overview() {
  const [search] = useSearchParams();
  const [selected, setSelected] = useState(
    search.get("dataset") || "all-examples",
  );
  const { selection } = useWorkspace();
  const { data, loading, error, retry } = useResource(
    "/workspace/overview",
    selection(selected),
  );
  const financial =
    data &&
    [data.allocation, data.expenditure, data.released].some(
      (value) => value !== null && value !== undefined,
    );
  const comparison =
    selected === "all-examples" ? data?.by_dataset || [] : data?.by_state || [];
  const chartKey = selected === "all-examples" ? "name" : "state";
  const genericCategory =
    data?.categories?.find(
      (item) => item.values?.length > 1 && item.values.length <= 30,
    ) || data?.categories?.[0];
  const stats = financial
    ? [
        {
          label: "Rows analysed",
          value: number(data.rows),
          note: `${number(data.datasets)} dataset${data.datasets === 1 ? "" : "s"}`,
          icon: FileSpreadsheet,
        },
        {
          label: "Budget allocation",
          value: money(data.allocation),
          note: "Confirmed financial units",
          icon: IndianRupee,
        },
        {
          label: "Expenditure",
          value: money(data.expenditure),
          note: "Recorded in the selected CSV",
          icon: BarChart3,
        },
        {
          label: "Fund utilization",
          value: percent(data.utilization),
          note: "Comparable allocation & spending",
          icon: Percent,
        },
      ]
    : [
        {
          label: "Rows analysed",
          value: number(data?.rows),
          icon: FileSpreadsheet,
        },
        { label: "Columns", value: number(data?.columns), icon: Table2 },
        {
          label: "Missing cells",
          value: number(data?.quality?.missing_cells),
          icon: Database,
        },
        {
          label: "Duplicate rows",
          value: number(data?.quality?.duplicate_rows),
          icon: BarChart3,
        },
      ];
  return (
    <>
      <PageTitle
        title="Overview"
        description="The main numbers, without the clutter."
        action={
          <DatasetSelect value={selected} onChange={setSelected} allowAll />
        }
      />
      <ErrorBox message={error} retry={retry} />
      {loading ? (
        <Loading />
      ) : (
        data && (
          <>
            <div className="scope-line">
              <span className="badge">
                {data.selected_name || "Selected dataset"}
              </span>
              <span>
                {data.is_demo
                  ? "Example figures are synthetic."
                  : "Only your selected CSV is analysed."}
              </span>
              <Link
                to={
                  selected === "all-examples"
                    ? "/datasets"
                    : `/datasets?dataset=${encodeURIComponent(selected)}`
                }
              >
                Review CSV
              </Link>
            </div>
            <StatCards items={stats} />
            {financial ? (
              <>
                <div className="chart-grid">
                  <Card
                    title={
                      selected === "all-examples"
                        ? "Allocation & expenditure"
                        : "State comparison"
                    }
                    subtitle="Amounts in ₹ crore"
                  >
                    <div className="chart-legend">
                      <span>
                        <i className="allocation-key" />
                        Allocation
                      </span>
                      <span>
                        <i className="expenditure-key" />
                        Expenditure
                      </span>
                    </div>
                    {comparison.length ? (
                      <ResponsiveContainer width="100%" height={260}>
                        <BarChart
                          data={comparison.slice(0, 10)}
                          margin={{ top: 18, right: 8, left: 0, bottom: 8 }}
                        >
                          <CartesianGrid
                            vertical={false}
                            stroke="#e8edf4"
                            strokeDasharray="3 4"
                          />
                          <XAxis
                            dataKey={chartKey}
                            tick={{ fill: "#637289", fontSize: 12 }}
                            tickLine={false}
                            axisLine={false}
                            tickFormatter={(value) =>
                              String(value).length > 18
                                ? `${String(value).slice(0, 16)}…`
                                : value
                            }
                          />
                          <YAxis
                            tickFormatter={(value) => number(value / 10000000)}
                            tick={{ fill: "#637289", fontSize: 12 }}
                            tickLine={false}
                            axisLine={false}
                            width={56}
                          />
                          <Tooltip content={<FinanceTip />} />
                          <Bar
                            dataKey="allocation"
                            name="Allocation"
                            fill="#c9d6eb"
                            radius={[4, 4, 0, 0]}
                            maxBarSize={44}
                            isAnimationActive={false}
                          />
                          <Bar
                            dataKey="expenditure"
                            name="Expenditure"
                            fill="#367780"
                            radius={[4, 4, 0, 0]}
                            maxBarSize={44}
                            isAnimationActive={false}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    ) : (
                      <Empty title="No regional comparison available" />
                    )}
                  </Card>
                  <Card
                    title="Spending over time"
                    subtitle="Available reporting periods · ₹ crore"
                  >
                    {data.trend?.length ? (
                      <ResponsiveContainer width="100%" height={290}>
                        <LineChart
                          data={data.trend}
                          margin={{ top: 25, right: 20, left: 0, bottom: 8 }}
                        >
                          <CartesianGrid
                            vertical={false}
                            stroke="#e8edf4"
                            strokeDasharray="3 4"
                          />
                          <XAxis
                            dataKey="year"
                            tick={{ fill: "#637289", fontSize: 12 }}
                            tickLine={false}
                            axisLine={false}
                          />
                          <YAxis
                            tickFormatter={(value) => number(value / 10000000)}
                            tick={{ fill: "#637289", fontSize: 12 }}
                            tickLine={false}
                            axisLine={false}
                            width={56}
                          />
                          <Tooltip content={<FinanceTip />} />
                          <Line
                            dataKey="expenditure"
                            name="Expenditure"
                            type="monotone"
                            stroke="#367780"
                            strokeWidth={2.5}
                            dot={{
                              r: 4,
                              fill: "#367780",
                              stroke: "white",
                              strokeWidth: 2,
                            }}
                            connectNulls={false}
                            isAnimationActive={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    ) : (
                      <Empty
                        title="No trend available"
                        text="This file has no comparable reporting periods."
                      />
                    )}
                  </Card>
                </div>
                <Card
                  title={
                    selected === "all-examples"
                      ? "Dataset summary"
                      : "Regional figures"
                  }
                  subtitle="Select a column heading to sort."
                >
                  <Table
                    rows={comparison}
                    columns={[
                      {
                        key: chartKey,
                        label:
                          selected === "all-examples" ? "Dataset" : "State",
                      },
                      { key: "allocation", label: "Allocation", render: money },
                      {
                        key: "expenditure",
                        label: "Expenditure",
                        render: money,
                      },
                      {
                        key: "utilization",
                        label: "Utilization",
                        render: percent,
                      },
                    ]}
                  />
                </Card>
              </>
            ) : (
              <div className="chart-grid">
                <Card
                  title="Numerical summary"
                  subtitle="Values retain their stated units."
                >
                  <Table
                    rows={data.numeric_summary || []}
                    columns={[
                      { key: "column", label: "Column" },
                      { key: "sum", label: "Total", render: number },
                      { key: "mean", label: "Average", render: number },
                      { key: "unit", label: "Unit" },
                    ]}
                    emptyText="No numerical columns were found in this CSV."
                  />
                </Card>
                <Card
                  title={
                    genericCategory
                      ? `${genericCategory.column} · row counts`
                      : "Category summary"
                  }
                >
                  {genericCategory?.values?.length ? (
                    <ResponsiveContainer width="100%" height={275}>
                      <BarChart
                        data={genericCategory.values.slice(0, 8)}
                        margin={{ top: 25, right: 10, left: 0, bottom: 10 }}
                      >
                        <CartesianGrid vertical={false} stroke="#e8edf4" />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 12, fill: "#637289" }}
                          tickLine={false}
                          axisLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fontSize: 12, fill: "#637289" }}
                          tickLine={false}
                          axisLine={false}
                          width={35}
                        />
                        <Tooltip />
                        <Bar
                          dataKey="count"
                          name="Rows"
                          fill="#367780"
                          radius={[4, 4, 0, 0]}
                          isAnimationActive={false}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <Empty title="No categorical comparison available" />
                  )}
                </Card>
              </div>
            )}
            {data.metrics?.length > 0 && (
              <Card title="Performance indicators">
                <div className="indicator-grid">
                  {data.metrics.map((metric, index) => (
                    <div key={`${metric.name}-${index}`}>
                      <span>{metric.name}</span>
                      <strong>
                        {number(metric.value)} <small>{metric.unit}</small>
                      </strong>
                      <p>
                        {metric.aggregation === "latest"
                          ? "Latest reporting period"
                          : metric.aggregation === "mean"
                            ? "Average"
                            : "Total"}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            )}
            <p className="page-note">
              {data.scope_note ||
                "Missing values stay missing. Financial utilization uses only comparable allocation and expenditure."}
            </p>
          </>
        )
      )}
    </>
  );
}
