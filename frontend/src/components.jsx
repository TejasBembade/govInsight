import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Database,
  LoaderCircle,
} from "lucide-react";
import { columnLabel, number } from "./api";
import { useWorkspace } from "./context";

export function PageTitle({ title, description, action }) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}
export function Card({ title, subtitle, action, className = "", children }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <div className="card-heading">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function Loading({ text = "Reading the dataset…" }) {
  return (
    <div className="loading" role="status">
      <LoaderCircle size={21} className="spin" />
      <span>{text}</span>
    </div>
  );
}
export function ErrorBox({ message, retry }) {
  if (!message) return null;
  return (
    <div className="error-box" role="alert">
      <AlertCircle size={19} />
      <div>
        <p>{message}</p>
        {retry && (
          <button className="text-button" onClick={retry}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
export function Empty({ title = "Nothing to show yet", text, children }) {
  return (
    <div className="empty">
      <Database size={28} />
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}
export function DatasetSelect({
  value,
  onChange,
  label = "Dataset",
  allowAll = false,
  placeholder = false,
}) {
  const { catalog, uploads } = useWorkspace();
  return (
    <label className="dataset-select">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {placeholder && <option value="">Choose a dataset…</option>}
        {allowAll && <option value="all-examples">All 3 examples</option>}
        {(catalog.data || []).length > 0 && (
          <optgroup label="Example datasets">
            {catalog.data.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </optgroup>
        )}
        {uploads.length > 0 && (
          <optgroup label="Your CSV files">
            {uploads.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}
export function DatasetBadge({ isDemo }) {
  return (
    <span className={`badge ${isDemo ? "example" : "private"}`}>
      {isDemo ? "Synthetic example" : "Your CSV"}
    </span>
  );
}
export function StatCards({ items, small = false }) {
  return (
    <div className={`stat-grid ${small ? "small" : ""}`}>
      {items.map(({ label, value, note, icon: Icon }) => (
        <div className="stat-card" key={label}>
          <div className="stat-label">
            {label}
            {Icon && <Icon size={18} />}
          </div>
          <strong>{value}</strong>
          {note && <span>{note}</span>}
        </div>
      ))}
    </div>
  );
}
export function Table({
  rows = [],
  columns,
  pageSize = 8,
  emptyText = "No rows to show.",
}) {
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState({ key: "", descending: false });
  const cols =
    columns ||
    Object.keys(rows[0] || {}).map((key) => ({ key, label: columnLabel(key) }));
  const values = useMemo(() => {
    if (!sort.key) return rows;
    return [...rows].sort((left, right) => {
      const a = left[sort.key],
        b = right[sort.key];
      if (a == null) return b == null ? 0 : 1;
      if (b == null) return -1;
      const comparison =
        typeof a === "number" && typeof b === "number"
          ? a - b
          : String(a).localeCompare(String(b));
      return comparison * (sort.descending ? -1 : 1);
    });
  }, [rows, sort]);
  useEffect(() => {
    setPage(0);
  }, [rows, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const renderValue = (value) =>
    value == null || value === "" ? (
      <span className="muted">—</span>
    ) : typeof value === "number" ? (
      number(value)
    ) : typeof value === "object" ? (
      JSON.stringify(value)
    ) : (
      String(value)
    );
  return (
    <>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {cols.map((column) => (
                <th
                  key={column.key}
                  aria-sort={
                    sort.key === column.key
                      ? sort.descending
                        ? "descending"
                        : "ascending"
                      : "none"
                  }
                >
                  <button
                    className="sort-button"
                    onClick={() =>
                      setSort((previous) => ({
                        key: column.key,
                        descending:
                          previous.key === column.key
                            ? !previous.descending
                            : false,
                      }))
                    }
                  >
                    {column.label}
                    {sort.key === column.key && (
                      <span>{sort.descending ? " ↓" : " ↑"}</span>
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {values
              .slice(page * pageSize, (page + 1) * pageSize)
              .map((row, index) => (
                <tr key={row.id ?? index}>
                  {cols.map((column) => (
                    <td key={column.key}>
                      {column.render
                        ? column.render(row[column.key], row)
                        : renderValue(row[column.key])}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
        {!rows.length && <p className="table-empty">{emptyText}</p>}
      </div>
      {pages > 1 && (
        <div className="pagination">
          <span>
            {number(rows.length)} rows · {page + 1} of {pages}
          </span>
          <div>
            <button
              className="icon-button"
              aria-label="Previous rows"
              disabled={page === 0}
              onClick={() => setPage((value) => value - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              className="icon-button"
              aria-label="Next rows"
              disabled={page >= pages - 1}
              onClick={() => setPage((value) => value + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
export function PlainAnswer({ text }) {
  return (
    <div className="answer-text">
      {String(text || "")
        .replace(/\*\*/g, "")
        .split(/\n+/)
        .filter(Boolean)
        .map((line, index) => (
          <p key={index}>
            {line.replace(/^#{1,6}\s*/, "").replace(/^[-*]\s+/, "• ")}
          </p>
        ))}
    </div>
  );
}
