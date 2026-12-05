import React, { useCallback, useMemo, useRef, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes } from "react-router-dom";
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Database,
  Landmark,
  Lightbulb,
  MessageSquare,
  X,
} from "lucide-react";
import { WorkspaceContext } from "./context";
import { useResource } from "./useResource";
import Overview from "./Overview";
import Datasets from "./Datasets";
import Assistant from "./Assistant";
import Suggestions from "./Suggestions";

function readUploads() {
  try {
    const saved = JSON.parse(
      localStorage.getItem("govinsight_csv_uploads") || "null",
    );
    if (Array.isArray(saved)) return saved;
    const previous = JSON.parse(
      localStorage.getItem("govinsight_submissions") || "[]",
    );
    return previous.map((item) => ({
      id: `submission:${item.id}`,
      name: item.name,
      filename: item.name,
      tracking_token: item.token,
      is_demo: false,
    }));
  } catch {
    return [];
  }
}

const navigation = [
  ["/", "Overview", BarChart3],
  ["/datasets", "Datasets", Database],
  ["/assistant", "AI Assistant", MessageSquare],
  ["/suggestions", "Suggestions", Lightbulb],
];

export default function App() {
  const catalog = useResource("/workspace/catalog");
  const { data: health } = useResource("/health");
  const [uploads, setUploads] = useState(readUploads);
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  const notify = useCallback((message, type = "success") => {
    clearTimeout(timer.current);
    setToast({ message, type });
    timer.current = setTimeout(() => setToast(null), 5000);
  }, []);
  const addUpload = (upload) => {
    const item = {
      id: upload.id,
      name: upload.name || upload.filename,
      filename: upload.filename,
      tracking_token: upload.tracking_token,
      row_count: upload.row_count,
      is_demo: false,
      created_at: upload.created_at,
    };
    setUploads((previous) => {
      const next = [
        item,
        ...previous.filter((value) => value.id !== item.id),
      ].slice(0, 40);
      try {
        localStorage.setItem("govinsight_csv_uploads", JSON.stringify(next));
      } catch {
        /* The file still works for the current browser session. */
      }
      return next;
    });
    return item;
  };
  const datasets = useMemo(
    () => [...(catalog.data || []), ...uploads],
    [catalog.data, uploads],
  );
  const selection = (id) => {
    const item = datasets.find((value) => value.id === id);
    return {
      dataset_id: id,
      ...(item?.tracking_token ? { tracking_token: item.tracking_token } : {}),
    };
  };
  return (
    <WorkspaceContext.Provider
      value={{
        catalog,
        datasets,
        uploads,
        health,
        addUpload,
        selection,
        notify,
      }}
    >
      <div className="app">
        <header className="app-header">
          <div className="header-inner">
            <Link to="/" className="brand">
              <span className="brand-mark">
                <Landmark size={23} />
              </span>
              <span>
                Gov<span className="brand-light">Insight</span>
              </span>
            </Link>
            <nav aria-label="Main navigation">
              {navigation.map(([path, label, Icon]) => (
                <NavLink
                  key={path}
                  to={path}
                  end={path === "/"}
                  className={({ isActive }) =>
                    `nav-link ${isActive ? "active" : ""}`
                  }
                >
                  <Icon size={18} />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
            <span className={`connection ${health ? "online" : ""}`}>
              <i />
              {health?.llm_configured
                ? "AI ready"
                : health
                  ? "Local mode"
                  : "Connecting"}
            </span>
          </div>
        </header>
        <main className="page-content">
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/datasets" element={<Datasets />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/suggestions" element={<Suggestions />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <footer className="app-footer">
          <span>GovInsight</span>
          <span>Upload a CSV. Understand the data.</span>
        </footer>
        {toast && (
          <div className={`toast ${toast.type}`} role="status">
            {toast.type === "error" ? (
              <AlertCircle size={18} />
            ) : (
              <CheckCircle2 size={18} />
            )}
            <span>{toast.message}</span>
            <button
              className="icon-button"
              aria-label="Dismiss notification"
              onClick={() => setToast(null)}
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>
    </WorkspaceContext.Provider>
  );
}
