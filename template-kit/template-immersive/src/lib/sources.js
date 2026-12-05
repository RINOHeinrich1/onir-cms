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
export function sourceUrl(raw, base = globalThis.location?.origin, legacy = false) {
  if (typeof raw !== "string" || /[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  const value = raw.trim();
  if (!/^https?:\/\/[^/]/i.test(value) && !/^\/(?!\/)/.test(value)) return null;
  try {
    const url = new URL(value, base);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    if (!legacy && (value.startsWith("/") || url.origin === base) && url.pathname.startsWith("/api/")) {
      if (url.pathname !== "/api/chat/source-resource" || !url.searchParams.get("t")) return null;
    }
    if (!legacy && value.startsWith("/") && url.pathname !== "/api/chat/source-resource") return null;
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

export function sourceResourceUrls(sources, base) {
  const urls = new Set();
  function visit(fields) {
    for (const field of fields) {
      if (field.children) for (const child of field.children) visit(child.fields);
      else if (["image", "file", "url"].includes(field.type)) for (const value of field.values) {
        const href = sourceUrl(value, base);
        if (href) urls.add(href);
      }
    }
  }
  for (const source of sources) visit(source.fields);
  return urls;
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
