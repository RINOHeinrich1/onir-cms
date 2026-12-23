export function formatValue(value) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString("fr-FR") : "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
function esc(value) { return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }
export function renderBusinessViewTable(data) {
  if (data.emptyResult || data.rowCount === 0) return `<p class="empty">${esc(data.emptyMessage || "Aucune donnée pour ces paramètres.")}</p>`;
  const head = data.columns.map((c) => `<th>${esc(c.label ?? c.key)}</th>`).join("");
  const rows = data.rows.map((r) => `<tr>${r.map((v) => `<td>${esc(formatValue(v))}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>${data.truncated ? `<p class="hint">Affichage limité aux premières lignes.</p>` : ""}`;
}
export function renderBusinessViewGraph(data, labelKey, valueKey) {
  if (data.emptyResult || data.rowCount === 0) return `<p class="empty">${esc(data.emptyMessage || "Aucune donnée pour ces paramètres.")}</p>`;
  const li = data.columns.findIndex((c) => c.key === labelKey);
  const vi = data.columns.findIndex((c) => c.key === valueKey);
  if (li < 0 || vi < 0) return `<p class="empty">Colonnes graphique introuvables.</p>`;
  const points = data.rows.map((r) => ({ label: formatValue(r[li]), value: Number(r[vi] ?? 0) })).filter((p) => Number.isFinite(p.value));
  const max = Math.max(1, ...points.map((p) => Math.abs(p.value)));
  const bars = points.map((p) => { const h = Math.round((Math.abs(p.value) / max) * 100); return `<div class="bar-item" title="${esc(p.label)} : ${esc(formatValue(p.value))}"><span class="bar-value">${esc(formatValue(p.value))}</span><div class="bar" style="height:${h}%"></div><span class="bar-label">${esc(p.label)}</span></div>`; }).join("");
  return `<div class="bar-chart" role="img" aria-label="Graphique ${esc(labelKey)} par ${esc(valueKey)}">${bars}</div>`;
}
