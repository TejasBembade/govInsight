import axios from "axios";

export const api = axios.create({ baseURL: "/api", timeout: 65000 });

export function errorText(error) {
  const detail = error.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((item) => item.msg).join("; ");
  if (error.code === "ECONNABORTED")
    return "This is taking longer than expected. Please try again.";
  return error.message || "Something went wrong. Please try again.";
}

export function number(value) {
  return value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(Number(value))
    ? "—"
    : new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(
        Number(value),
      );
}

export function money(value) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(Number(value))
  )
    return "—";
  const amount = Number(value);
  if (Math.abs(amount) >= 10000000) return `₹${number(amount / 10000000)} Cr`;
  if (Math.abs(amount) >= 100000) return `₹${number(amount / 100000)} L`;
  return `₹${number(amount)}`;
}

export function percent(value) {
  return value === null || value === undefined ? "—" : `${number(value)}%`;
}

export function columnLabel(value) {
  return String(value)
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
