"use client";

import { useState } from "react";
import {
  prepareBarSeries,
  prepareHeatmap,
  prepareHistogram,
  preparePivot,
  prepareTreemap,
} from "@/domain/business-views/visualization-data";

type Spec = {
  pivot?: { rows: string[]; columns: string[]; value: string; aggregate: string };
  version?: number;
  kind?: string;
  x?: string;
  y?: string;
  series?: string | null;
  stack?: string;
  orientation?: string;
  binCount?: number;
  target?: number;
  value?: string;
  title?: string;
  unit?: string;
  source?: string;
};
type Column = { key: string; type: string };

function formatAxisValue(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(0)}k`;
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2);
}

function fmt(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

// Query results are ordered JSON rows, not entities with a guaranteed unique ID.
// A typed row signature distinguishes values that have the same display label;
// the occurrence counter preserves every legitimate duplicate. The JSON tuple
// also avoids delimiter collisions and does not depend on a row's position.
function withRowKeys<T extends { row: unknown[] }>(entries: readonly T[]) {
  const occurrences = new Map<string, number>();
  return entries.map((entry) => {
    const signature = JSON.stringify(entry.row);
    const occurrence = (occurrences.get(signature) ?? 0) + 1;
    occurrences.set(signature, occurrence);
    return { ...entry, rowKey: JSON.stringify([signature, occurrence]) };
  });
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
    const prepared = prepareBarSeries(spec, columns, rows);
    const barMax = Math.max(1, ...prepared.series.flatMap((entry) => entry.values));
    content =
      prepared.labels.length === 0 ? (
        table
      ) : (
        <div className="business-view-bars">
          <div
            className="hint"
            style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}
          >
            <span>{columns[index(spec?.x)]?.key ?? spec?.x}</span>
            <span>{columns[index(spec?.y)]?.key ?? spec?.y}</span>
          </div>
          {prepared.labels.map((label, index) => (
            <div className="business-view-bar-row" key={label}>
              <span>{label}</span>
              <div style={{ display: "grid", gap: "0.15rem" }}>
                {prepared.series.map((entry) => (
                  <div
                    className="business-view-bar-track"
                    key={entry.name}
                    title={`${entry.name} · ${label} : ${fmt(entry.values[index] ?? 0)}${spec.unit ? ` ${spec.unit}` : ""}`}
                  >
                    <div
                      style={{
                        width: `${Math.max(0, Math.min(100, ((entry.values[index] ?? 0) / barMax) * 100))}%`,
                      }}
                    />
                  </div>
                ))}
              </div>
              <strong>
                {prepared.series.length === 1 ? fmt(prepared.series[0]?.values[index] ?? 0) : ""}
                {spec.unit ? ` ${spec.unit}` : ""}
              </strong>
            </div>
          ))}
        </div>
      );
  } else if (kind === "histogram" && rows.length > 0) {
    const bins = prepareHistogram(spec ?? {}, columns, rows);
    const hMax = Math.max(1, ...bins.map((bin) => bin.count));
    content = (
      <div className="business-view-histogram">
        <div className="hint" style={{ display: "flex", justifyContent: "space-between" }}>
          <span>{columns[index(spec?.x ?? spec?.y)]?.key ?? ""}</span>
          <span>Effectif</span>
        </div>
        {bins.map((bin) => (
          <div
            key={bin.label}
            className="business-view-histogram-column"
            title={`${bin.label} : ${bin.count}`}
          >
            <div style={{ height: `${(bin.count / hMax) * 100}%` }} />
            <span>{bin.count}</span>
          </div>
        ))}
      </div>
    );
  } else if (kind === "scatter" && spec?.x !== undefined && spec?.y !== undefined) {
    const xs = numericRows.map((entry) => Number(entry.x)).filter(Number.isFinite);
    const ys = numericRows.map((entry) => entry.y).filter(Number.isFinite);
    const xMin = xs.length > 0 ? Math.min(...xs) : 0;
    const xMax = xs.length > 0 ? Math.max(...xs) : 1;
    const yMin = ys.length > 0 ? Math.min(...ys) : 0;
    const yMax = ys.length > 0 ? Math.max(...ys) : 1;
    const left = 46;
    const right = 10;
    const top = 10;
    const bottom = 34;
    const plotW = 400 - left - right;
    const plotH = 260 - top - bottom;
    const xLabel = columns[index(spec?.x)]?.key ?? spec?.x;
    const yLabel = columns[index(spec?.y)]?.key ?? spec?.y;
    const labelKey = columns[0]?.key;
    content = (
      <div className="business-view-chart">
        <svg
          className="business-view-line"
          viewBox="0 0 400 260"
          role="img"
          aria-label={spec.title ?? "Nuage de points"}
        >
          <line
            x1={left}
            y1={top + plotH}
            x2={left + plotW}
            y2={top + plotH}
            stroke="currentColor"
            strokeOpacity="0.5"
          />
          <line
            x1={left}
            y1={top}
            x2={left}
            y2={top + plotH}
            stroke="currentColor"
            strokeOpacity="0.5"
          />
          {[0, 0.5, 1].map((ratio) => {
            const value = yMin + (yMax - yMin) * ratio;
            const y = top + plotH - ratio * plotH;
            return (
              <g key={`y-${ratio}`}>
                <line
                  x1={left}
                  y1={y}
                  x2={left + plotW}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity="0.12"
                />
                <text x={left - 5} y={y + 3} textAnchor="end" fontSize="8" fill="currentColor">
                  {formatAxisValue(value)}
                </text>
              </g>
            );
          })}
          {[0, 0.5, 1].map((ratio) => {
            const x = left + ratio * plotW;
            const value = xMin + (xMax - xMin) * ratio;
            return (
              <text
                key={`x-${ratio}`}
                x={x}
                y={top + plotH + 12}
                textAnchor="middle"
                fontSize="8"
                fill="currentColor"
              >
                {formatAxisValue(value)}
              </text>
            );
          })}
          <text x={left + plotW / 2} y={252} textAnchor="middle" fontSize="9" fill="currentColor">
            {xLabel}
          </text>
          <text
            x={12}
            y={top + plotH / 2}
            textAnchor="middle"
            fontSize="9"
            fill="currentColor"
            transform={`rotate(-90 12 ${top + plotH / 2})`}
          >
            {yLabel}
          </text>
          {numericRows.slice(0, 200).map((entry) => {
            const x =
              xMax === xMin ? 50 : ((Number(entry.x) - xMin) / (xMax - xMin)) * plotW + left;
            const y = yMax === yMin ? 50 : top + plotH - ((entry.y - yMin) / (yMax - yMin)) * plotH;
            const rowLabel = labelKey === undefined ? "" : fmt(entry.row[index(labelKey)]);
            return (
              <circle
                key={`${String(entry.x)}-${x}-${y}`}
                cx={x}
                cy={y}
                r="2.6"
                fill="currentColor"
                fillOpacity="0.75"
                stroke="var(--bg)"
                strokeWidth="0.5"
              >
                <title>{`${rowLabel !== "" ? `${rowLabel} — ` : ""}${xLabel} : ${fmt(entry.x)} · ${yLabel} : ${fmt(entry.y)}`}</title>
              </circle>
            );
          })}
        </svg>
        <p className="hint" style={{ margin: 0 }}>
          Survolez un point pour afficher ses valeurs.
        </p>
      </div>
    );
  } else if (kind === "gauge" && rows[0] !== undefined) {
    const valueIndex = Math.max(0, index(spec?.value ?? spec?.y));
    const value = Number(rows[0][valueIndex] ?? 0);
    const bounded =
      spec?.target !== undefined
        ? Math.max(0, Math.min(100, (value / spec.target) * 100))
        : Math.max(0, Math.min(100, value));
    content = (
      <div className="business-view-gauge">
        <div style={{ width: `${bounded}%` }} />
        <strong>{fmt(value)}</strong>
      </div>
    );
  } else if (kind === "pivot" && rows.length > 0) {
    const pivot = preparePivot(spec ?? {}, columns, rows);
    content = (
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th></th>
              {pivot.colKeys.map((key) => (
                <th key={key}>{key}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pivot.rowKeys.map((key, i) => (
              <tr key={key}>
                <th>{key}</th>
                {pivot.values[i]?.map((value, j) => (
                  <td key={`${key}-${pivot.colKeys[j] ?? j}`}>{fmt(value)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } else if (kind === "heatmap" && rows.length > 0) {
    const heat = prepareHeatmap(spec ?? {}, columns, rows);
    const maxHeat = Math.max(1, ...heat.values.flat());
    content = (
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th></th>
              {heat.cols.map((key) => (
                <th key={key}>{key}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {heat.rows.map((key, i) => (
              <tr key={key}>
                <th>{key}</th>
                {heat.values[i]?.map((value, j) => (
                  <td
                    key={`${key}-${heat.cols[j] ?? j}`}
                    style={{
                      background: `rgb(30 95 74 / ${Math.round((value / maxHeat) * 0.55 * 100) / 100})`,
                    }}
                  >
                    {fmt(value)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } else if (kind === "treemap" && rows.length > 0) {
    const items = prepareTreemap(spec ?? {}, columns, rows);
    content = (
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
        {items.map((item) => (
          <div
            key={item.label}
            className="card"
            style={{ flex: `${Math.max(1, item.value)} 1 8rem`, padding: "0.6rem" }}
          >
            <strong>{item.label}</strong>
            <div>
              {fmt(item.value)}
              {spec?.unit ? ` ${spec.unit}` : ""}
            </div>
          </div>
        ))}
      </div>
    );
  } else if (
    (kind === "area" || kind === "stacked_area") &&
    spec?.x !== undefined &&
    rows.length > 1
  ) {
    const points = numericRows
      .map(
        (entry, i) =>
          `${(i / Math.max(1, numericRows.length - 1)) * 100},${100 - Math.max(0, Math.min(100, (entry.y / max) * 100))}`,
      )
      .join(" ");
    content = (
      <svg
        className="business-view-line"
        viewBox="0 0 100 100"
        role="img"
        aria-label={spec?.title ?? "Aire"}
      >
        <polygon
          points={`0,100 ${points} 100,100`}
          fill="rgb(30 95 74 / 0.2)"
          stroke="#1e5f4a"
          strokeWidth="1.2"
        />
      </svg>
    );
  } else if (kind === "bullet" && rows[0] !== undefined) {
    const valueIndex = Math.max(0, index(spec?.value));
    const value = Number(rows[0][valueIndex] ?? 0);
    const target = spec?.target ?? Math.max(1, value);
    const pct = Math.max(0, Math.min(100, (value / target) * 100));
    content = (
      <div className="business-view-gauge">
        <div style={{ width: `${pct}%` }} />
        <strong>
          {fmt(value)} / cible {fmt(target)}
        </strong>
      </div>
    );
  } else if (kind === "line" && spec?.x !== undefined && rows.length > 1) {
    const left = 46,
      right = 10,
      top = 10,
      bottom = 34,
      plotW = 400 - left - right,
      plotH = 260 - top - bottom;
    const yMax = Math.max(1, ...numericRows.map((entry) => entry.y));
    const points = withRowKeys(numericRows).map((entry, i) => {
      const x = numericRows.length > 1 ? (i / (numericRows.length - 1)) * plotW + left : left;
      const y = top + plotH - (Math.max(0, Math.min(100, (entry.y / yMax) * 100)) * plotH) / 100;
      return { x, y, entry };
    });
    const xLabel = columns[index(spec?.x)]?.key ?? spec?.x;
    content = (
      <div className="business-view-chart">
        <svg
          className="business-view-line"
          viewBox="0 0 400 260"
          role="img"
          aria-label={spec?.title ?? "Graphique en ligne"}
        >
          <line
            x1={left}
            y1={top + plotH}
            x2={left + plotW}
            y2={top + plotH}
            stroke="currentColor"
            strokeOpacity="0.5"
          />
          <line
            x1={left}
            y1={top}
            x2={left}
            y2={top + plotH}
            stroke="currentColor"
            strokeOpacity="0.5"
          />
          {[0, 0.5, 1].map((ratio) => {
            const y = top + plotH - ratio * plotH;
            return (
              <g key={ratio}>
                <line
                  x1={left}
                  y1={y}
                  x2={left + plotW}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity="0.12"
                />
                <text x={left - 5} y={y + 3} textAnchor="end" fontSize="8" fill="currentColor">
                  {formatAxisValue(yMax * ratio)}
                </text>
              </g>
            );
          })}
          <polyline
            points={points.map((point) => `${point.x},${point.y}`).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          {points.map((point) => (
            <circle key={point.entry.rowKey} cx={point.x} cy={point.y} r="2.2" fill="currentColor">
              <title>{`${fmt(point.entry.x)} — ${fmt(point.entry.y)}`}</title>
            </circle>
          ))}
          <text x={left} y={top + plotH + 14} textAnchor="start" fontSize="8" fill="currentColor">
            {fmt(numericRows[0]?.x)}
          </text>
          <text
            x={left + plotW}
            y={top + plotH + 14}
            textAnchor="end"
            fontSize="8"
            fill="currentColor"
          >
            {fmt(numericRows[numericRows.length - 1]?.x)}
          </text>
          <text x={left + plotW / 2} y={252} textAnchor="middle" fontSize="9" fill="currentColor">
            {xLabel}
          </text>
        </svg>
        <p className="hint" style={{ margin: 0 }}>
          Survolez un point pour afficher ses valeurs.
        </p>
      </div>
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
        className="business-view-chart"
        style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}
      >
        <div
          className={`business-view-pie ${kind === "donut" ? "is-donut" : ""}`}
          style={{ background: `conic-gradient(${gradient})` }}
          role="img"
          aria-label={spec?.title ?? "Répartition"}
        />
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "grid",
            gap: "0.35rem",
            fontSize: "0.8rem",
          }}
        >
          {withRowKeys(numericRows.slice(0, 8)).map((entry, i) => (
            <li key={entry.rowKey}>
              <span
                style={{
                  display: "inline-block",
                  width: "0.65rem",
                  height: "0.65rem",
                  borderRadius: "50%",
                  background: colors[i % colors.length],
                  marginRight: "0.4rem",
                }}
              />
              {fmt(entry.x)} — {fmt(entry.y)} ({Math.round((Math.max(0, entry.y) / total) * 100)}%)
            </li>
          ))}
        </ul>
      </div>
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
          <option value="scatter">Nuage de points</option>
          <option value="histogram">Histogramme</option>
          <option value="gauge">Gauge</option>
          <option value="area">Aire</option>
          <option value="stacked_area">Aire empilée</option>
          <option value="pivot">Tableau croisé</option>
          <option value="heatmap">Carte de chaleur</option>
          <option value="treemap">Treemap</option>
          <option value="bullet">Bullet</option>
        </select>
      </div>
      {content}
    </div>
  );
}
