import { normalizeSources, resourceKind, scalarText, sourceUrl } from "../lib/sources.js";

export function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
export function link(href, label) {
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
      media.loading = "lazy";
      media.referrerPolicy = "no-referrer";
    } else {
      media.controls = true;
      media.preload = "none";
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
export function updateSources(root, message, locale = "fr") {
  const groups = normalizeSources(message.sources);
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
  const pending = message.sourceEnrichment === "pending";
  let status = root.querySelector(".source-pending");
  if (pending && !status) {
    status = node("div", "source-pending", "Recherche de compléments…");
    status.setAttribute("role", "status");
    root.append(status);
  } else if (!pending && status) status.remove();
  root.hidden = groups.length === 0 && !pending;
}

export const SOURCE_STYLE = `
  .source-list { display:grid; gap:8px; margin-top:8px; min-width:0; max-width:100%; }
  .source-list[hidden], .source-preview[hidden] { display:none; }
  .source-card, .tool-result { border:1px solid color-mix(in srgb,currentColor 18%,transparent); border-radius:9px; padding:8px; min-width:0; max-width:100%; white-space:normal; overflow-wrap:anywhere; }
  .source-title { font-weight:700; font-size:.95em; margin-bottom:5px; }
  .source-field, .tool-field { margin-top:5px; min-width:0; }
  .source-label, .tool-label { display:block; font-weight:600; font-size:.85em; opacity:.8; }
  .source-value { white-space:pre-wrap; }
  .source-resource { margin-top:4px; min-width:0; }
  .source-preview, .tool-image, .block-image { display:block; max-width:100%; width:auto; max-height:300px; border-radius:6px; }
  audio.source-preview, video.source-preview { width:100%; min-width:0; }
  .source-link { color:inherit; text-decoration:underline; overflow-wrap:anywhere; font-size:.9em; }
  .source-pending, .source-unavailable { font-size:.85em; opacity:.8; }
  .tool-results { display:grid; gap:6px; margin-top:6px; }
  .tool-value { overflow-wrap:anywhere; }
`;
