"use client";

import { useState } from "react";

type Spec = {
  version?: number;
  kind?: string;
  x?: string;
  y?: string;
  value?: string;
  title?: string;
  unit?: string;
  source?: string;
};
type Column = { key: string; type: string };

function fmt(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function BusinessViewVisualization({
  spec,
  columns,
  rows,
}: {
  spec: Spec | null;
  columns: Column[];
  rows: unknown[][];
}) {
  const initialKind = spec?.kind ?? "table";
  const [kind, setKind] = useState(initialKind === "table" ? "table" : initialKind);
  const index = (key: string | undefined) => columns.findIndex((c) => c.key === key);
  const numericRows = rows.map((row) => ({
    row,
    x: row[index(spec?.x)] ?? row[0],
    y: Number(row[index(spec?.y ?? spec?.value)] ?? 0),
  }));
  const max = Math.max(1, ...numericRows.map((entry) => (Number.isFinite(entry.y) ? entry.y : 0)));
  const table = (
    <div className="table-scroll">
      <table className="table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key}>{column.key}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.map((value) => fmt(value)).join("|")}>
              {row.map((value, cellIndex) => (
                <td key={columns[cellIndex]?.key ?? String(cellIndex)}>{fmt(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  let content: React.ReactNode = table;
  if (kind === "metric" && rows[0] !== undefined) {
    const valueIndex = Math.max(0, index(spec?.value ?? spec?.y));
    content = (
      <div className="business-view-metric">
        <strong>{fmt(rows[0][valueIndex])}</strong>
        <span>{spec?.unit ?? columns[valueIndex]?.key ?? ""}</span>
      </div>
    );
  } else if (kind === "bar" && spec?.x !== undefined) {
    content = (
      <div className="business-view-bars">
        {numericRows.slice(0, 30).map((entry) => (
          <div className="business-view-bar-row" key={`${fmt(entry.x)}:${entry.y}`}>
            <span>{fmt(entry.x)}</span>
            <div className="business-view-bar-track">
              <div style={{ width: `${Math.max(0, Math.min(100, (entry.y / max) * 100))}%` }} />
            </div>
            <strong>
              {fmt(entry.y)}
              {spec.unit ? ` ${spec.unit}` : ""}
            </strong>
          </div>
        ))}
      </div>
    );
  } else if (kind === "line" && spec?.x !== undefined && rows.length > 1) {
    const points = numericRows
      .map((entry, i) => {
        const x = numericRows.length > 1 ? (i / (numericRows.length - 1)) * 100 : 0;
        const y = 100 - Math.max(0, Math.min(100, (entry.y / max) * 100));
        return `${x},${y}`;
      })
      .join(" ");
    content = (
      <svg
        className="business-view-line"
        viewBox="0 0 100 100"
        role="img"
        aria-label={spec?.title ?? "Graphique en ligne"}
      >
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  } else if ((kind === "pie" || kind === "donut") && spec?.x !== undefined) {
    const total = numericRows.reduce((sum, entry) => sum + Math.max(0, entry.y), 0) || 1;
    let cursor = 0;
    const colors = [
      "#1e5f4a",
      "#d97706",
      "#2563eb",
      "#9333ea",
      "#dc2626",
      "#0891b2",
      "#65a30d",
      "#64748b",
    ];
    const gradient = numericRows
      .slice(0, 8)
      .map((entry, i) => {
        const start = (cursor / total) * 100;
        cursor += Math.max(0, entry.y);
        const end = (cursor / total) * 100;
        return `${colors[i % colors.length]} ${start}% ${end}%`;
      })
      .join(", ");
    content = (
      <div
        className={`business-view-pie ${kind === "donut" ? "is-donut" : ""}`}
        style={{ background: `conic-gradient(${gradient})` }}
        role="img"
        aria-label={spec?.title ?? "Répartition"}
      />
    );
  }
  return (
    <div style={{ display: "grid", gap: "0.6rem" }}>
      <div
        className="tools"
        style={{ margin: 0, justifyContent: "space-between", alignItems: "center" }}
      >
        <strong>{spec?.title ?? "Visualisation"}</strong>
        <select
          value={kind}
          onChange={(event) => setKind(event.target.value)}
          aria-label="Type de visualisation"
        >
          <option value="table">Tableau</option>
          <option value="metric">Métrique</option>
          <option value="bar">Barres</option>
          <option value="line">Ligne</option>
          <option value="pie">Camembert</option>
          <option value="donut">Donut</option>
        </select>
      </div>
      {content}
    </div>
  );
}
