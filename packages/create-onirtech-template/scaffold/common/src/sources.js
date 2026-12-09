// Rendu générique des champs autorisés, dérivé de Starter 1.8.1.
// Contrat public Host : aucune connaissance des modèles métier ni des clés de stockage.
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const string = (value, fallback = "") => typeof value === "string" && value !== "" ? value : fallback;
const NATIVE_MEDIA = new Map([
  ...["jpeg", "png", "webp", "gif", "avif"].map((type) => [`image/${type}`, "image"]),
  ...["mpeg", "wav", "ogg"].map((type) => [`audio/${type}`, "audio"]),
  ...["mp4", "webm"].map((type) => [`video/${type}`, "video"]),
]);

// Les Web Components page/widget vivent sur l'origine du Host. Ne jamais utiliser
// l'origine du module JS, qui peut être celle du stockage des templates.
export function sourceUrl(raw, base = globalThis.location?.origin) {
  if (typeof raw !== "string" || /[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  const value = raw.trim();
  if (!/^https?:\/\/[^/]/i.test(value) && !/^\/(?!\/)/.test(value)) return null;
  try {
    const url = value.startsWith("/") ? new URL(value, base) : new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    if ((value.startsWith("/") || url.origin === base) && (url.pathname === "/api" || url.pathname.startsWith("/api/"))) {
      if (url.pathname !== "/api/chat/source-resource" || !url.searchParams.get("t")) return null;
    }
    if (value.startsWith("/") && url.pathname !== "/api/chat/source-resource") return null;
    return url.href;
  } catch {
    return null;
  }
}

export function resourceKind(field, href) {
  const url = new URL(href);
  // Une extension opaque déclarée n'est pas une attestation de type.
  if (url.pathname === "/api/chat/source-resource" && url.searchParams.has("extension")) return "link";
  if (field.type === "image") return "image";
  return field.type === "file" ? NATIVE_MEDIA.get(field.mime) ?? "link" : "link";
}

export function normalizeSources(raw) {
  let budget = 10000; // garde locale, supérieure au budget serveur par message
  function fields(value, depth) {
    if (!Array.isArray(value) || depth > 3) return [];
    const result = [];
    for (const field of value.slice(0, 40)) {
      if (--budget < 0 || !isObject(field) || !string(field.key)) continue;
      const type = string(field.type, "text");
      const item = { key: field.key, label: string(field.label, field.key), type, unit: string(field.unit), mime: string(field.mime) };
      const rawValue = field.value;
      if (type === "fiche" || type === "tableau_de_fiches") {
        const children = (type === "fiche" ? [rawValue] : Array.isArray(rawValue) ? rawValue.slice(0, 20) : [])
          .filter(isObject).map((child) => ({ label: string(child.label, string(child.modelKey)), fields: fields(child.fields, depth + 1) }))
          .filter((child) => child.fields.length > 0);
        if (children.length) result.push({ ...item, children });
      } else {
        const values = (Array.isArray(rawValue) ? rawValue.slice(0, 50) : [rawValue]).filter((entry) =>
          typeof entry === "string" ? entry.trim() !== "" : typeof entry === "boolean" || (typeof entry === "number" && Number.isFinite(entry)));
        if (values.length) result.push({ ...item, values });
      }
    }
    return result;
  }
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 50).filter(isObject).map((source, index) => ({
    id: string(source.id, String(index)), modelKey: string(source.modelKey), label: string(source.label, string(source.modelKey, "Source")), fields: fields(source.fields, 0),
  })).filter((source) => source.fields.length > 0);
}

export function scalarText(field, value, locale = "fr") {
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (field.type === "number" && typeof value === "number") {
    // Preserve precision (Intl defaults to a maximum of three fraction digits).
    let text = String(value);
    try { text = new Intl.NumberFormat(locale, { maximumSignificantDigits: 21 }).format(value); } catch { /* fallback */ }
    return field.unit ? `${text} ${field.unit}` : text;
  }
  if (field.type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split("-").reverse().join("/");
  return String(value);
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function link(href, label) {
  const anchor = node("a", "source-link", label);
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.referrerPolicy = "no-referrer";
  return anchor;
}
function renderResource(field, value) {
  const href = sourceUrl(value);
  if (!href) return node("span", "source-unavailable", "Ressource indisponible");
  const kind = resourceKind(field, href);
  const root = node("div", "source-resource");
  const extension = new URL(href).pathname === "/api/chat/source-resource" ? new URL(href).searchParams.get("extension") : null;
  const anchor = link(href, field.type === "url" ? value : `Consulter le fichier${extension && /^[a-z0-9]{1,16}$/.test(extension) ? ` (.${extension})` : ""}`);
  if (kind !== "link") {
    const media = node(kind === "image" ? "img" : kind, "source-preview");
    if (kind === "image") {
      media.alt = field.label;
      media.setAttribute("loading", "lazy");
      media.referrerPolicy = "no-referrer";
    } else {
      media.controls = true;
      media.setAttribute("preload", "none");
      media.setAttribute("aria-label", field.label);
    }
    media.addEventListener("error", () => {
      media.hidden = true;
      root.insertBefore(node("span", "source-unavailable", "Aperçu indisponible"), anchor);
    }, { once: true });
    root.append(media);
    root.append(anchor);
    media.src = href;
    return root;
  }
  root.append(anchor);
  return root;
}
function renderGroup(group, locale) {
  const card = node("section", "source-card");
  card.append(node("div", "source-title", group.label));
  for (const field of group.fields) {
    const row = node("div", "source-field");
    row.append(node("div", "source-label", field.label));
    if (field.children) {
      for (const child of field.children) row.append(renderGroup(child, locale));
    } else if (["image", "file", "url"].includes(field.type)) {
      for (const value of field.values) row.append(renderResource(field, value));
    } else {
      row.append(node("div", "source-value", field.values.map((value) => scalarText(field, value, locale)).join(" · ")));
    }
    card.append(row);
  }
  return card;
}

// Réconciliation locale : les groupes inchangés gardent leurs lecteurs DOM.
export function updateSources(root, sources, locale = "fr") {
  const groups = normalizeSources(sources);
  const previous = root.__sourceCards ?? new Map();
  const next = new Map();
  let position = root.firstChild;
  groups.forEach((group, index) => {
    const key = JSON.stringify([group.modelKey, group.id, index]);
    const signature = JSON.stringify([locale, group]);
    let card = previous.get(key);
    if (!card || card.__sourceSignature !== signature) {
      const old = card;
      card = renderGroup(group, locale);
      card.__sourceSignature = signature;
      if (old) {
        if (position === old) position = old.nextSibling;
        old.remove();
      }
    }
    if (card !== position) root.insertBefore(card, position);
    position = card.nextSibling;
    next.set(key, card);
  });
  for (const [key, card] of previous) if (!next.has(key)) card.remove();
  root.__sourceCards = next;
  root.hidden = groups.length === 0;
}

export function renderSources(sources, locale = "fr") {
  const root = node("div", "source-list");
  updateSources(root, sources, locale);
  return root;
}

export const SOURCE_STYLE = `
  .source-list { display:grid; gap:8px; margin-top:8px; min-width:0; max-width:100%; }
  .source-list[hidden], .source-preview[hidden] { display:none; }
  .source-card { border:1px solid color-mix(in srgb,currentColor 18%,transparent); border-radius:9px; padding:8px; min-width:0; max-width:100%; white-space:normal; overflow-wrap:anywhere; }
  .source-title { font-weight:700; font-size:.95em; margin-bottom:5px; }
  .source-field { margin-top:5px; min-width:0; }
  .source-label { display:block; font-weight:600; font-size:.85em; opacity:.8; }
  .source-value { white-space:pre-wrap; }
  .source-resource { margin-top:4px; min-width:0; }
  .source-preview { display:block; max-width:100%; width:auto; max-height:300px; border-radius:6px; }
  audio.source-preview, video.source-preview { width:100%; min-width:0; }
  .source-link { color:inherit; text-decoration:underline; overflow-wrap:anywhere; font-size:.9em; }
  .source-unavailable { font-size:.85em; opacity:.8; }
`;
