import { formatToolFieldValue, renderFallbackText, resolveBlock } from "./blocks.js";
import { normalizeSources, sourceResourceUrls, sourceUrl } from "./sources.js";
import { node } from "./source-renderer.js";

function el(tag, props = {}) {
  const element = node(tag, props.class, props.text);
  for (const [key, value] of Object.entries(props)) {
    if (key !== "class" && key !== "text" && value != null) element.setAttribute(key, value);
  }
  return element;
}

export function hasGenericSources(message) {
  return Array.isArray(message.sources) && message.sources.length > 0;
}

export function visibleLegacyMedia(message, seen) {
  // Fallback historique uniquement lorsque le message ne porte pas de sources
  // génériques. Un tableau sources vide ne doit jamais être complété par le legacy.
  if (hasGenericSources(message)) return [];
  return (Array.isArray(message.medias) ? message.medias : []).filter((media) => {
    const href = sourceUrl(media?.url, undefined, true);
    if (!href || seen.has(href)) return false;
    seen.add(href);
    return true;
  });
}

// Les actions sont des fonctions ; on compare le contexte déclaratif seul.
export function contextSignature(ctx) {
  const { messages: _messages, ...state } = ctx.state;
  return JSON.stringify([state, ctx.params, ctx.theme, ctx.brand, ctx.locale, ctx.resources, ctx.consent, ctx.link, ctx.capabilities]);
}

export function messageBaseSignature(message, ctx) {
  // Include only source URLs that overlap a historical image/media (not newly
  // added source URLs, which must not restart existing players).
  const legacy = new Set((Array.isArray(message.medias) ? message.medias : []).map((media) => sourceUrl(media?.url, undefined, true)));
  for (const block of Array.isArray(message.blocks) ? message.blocks : []) {
    const resolved = resolveBlock(block);
    if (resolved?.type === "image") legacy.add(sourceUrl(resolved.url, undefined, true));
    if (resolved?.type === "tool_search_result") for (const item of resolved.items) for (const field of item.fields) {
      if (field.type === "image") legacy.add(sourceUrl(field.value, undefined, true));
    }
  }
  const overlap = [...sourceResourceUrls(normalizeSources(message.sources))].filter((url) => legacy.has(url)).sort();
  return JSON.stringify([message.role, message.authorName, message.content, message.blocks, message.medias, message.at, ctx?.brand, ctx?.params?.assistant_logo, ctx?.locale, overlap]);
}

export function messageSignature(message, ctx) {
  return JSON.stringify([messageBaseSignature(message, ctx), message.sources]);
}

export function reconcileMessages(list, cache, messages, ctx, create, update) {
  const current = new Set(messages.map((message) => message.id));
  for (const [id, item] of cache) if (!current.has(id)) { item.remove(); cache.delete(id); }
  let position = list.firstChild;
  for (const message of messages) {
    let item = cache.get(message.id);
    const base = messageBaseSignature(message, ctx);
    const signature = JSON.stringify([base, message.sources]);
    if (!item || item.__baseSignature !== base) {
      const old = item;
      item = create(message);
      item.__baseSignature = base;
      if (old) {
        if (position === old) position = old.nextSibling;
        old.remove();
      }
      cache.set(message.id, item);
    }
    if (item.__messageSignature !== signature) {
      update(item, message);
      item.__messageSignature = signature;
    }
    if (item !== position) list.insertBefore(item, position);
    position = item.nextSibling;
  }
}

/** Rendu générique des blocs, par type de champ — jamais par `ficheKey`. */
function renderToolSearchResult(container, block, seen) {
  if (!Array.isArray(block.items) || block.items.length === 0) return 0;
  const section = el("section", { class: "tool-results" });
  for (const item of block.items) {
    const card = el("div", { class: "tool-result" });
    for (const field of item.fields) {
      if (field.type === "image") {
        const url = sourceUrl(field.value, undefined, true);
        if (url !== null && !seen.has(url)) {
          seen.add(url);
          card.appendChild(el("img", { class: "tool-image", src: url, alt: field.label }));
        }
        continue;
      }
      const row = el("div", { class: "tool-field" });
      row.appendChild(el("span", { class: "tool-label", text: field.label }));
      if (field.type === "url" || field.type === "email") {
        const href =
          field.type === "email" && typeof field.value === "string"
            ? `mailto:${field.value}`
            : sourceUrl(field.value, undefined, true);
        row.appendChild(
          href === null || href === undefined
            ? el("span", { class: "tool-value", text: formatToolFieldValue(field) })
            : el("a", {
                class: "tool-value",
                href,
                target: "_blank",
                rel: "noopener noreferrer",
                text: formatToolFieldValue(field),
              }),
        );
      } else {
        row.appendChild(
          el("span", { class: "tool-value", text: formatToolFieldValue(field) }),
        );
      }
      card.appendChild(row);
    }
    if (card.childNodes.length > 0) section.appendChild(card);
  }
  if (section.childNodes.length === 0) return 0;
  container.appendChild(section);
  return 1;
}

/**
 * Affiche les blocs connus. Si aucun bloc exploitable (type ou
 * `contractVersion` inconnus), retombe sur `content` — sans HTML brut.
 */
export function appendMessageBlocks(container, message, renderMarkdown, seen) {
  const blocks = Array.isArray(message.blocks) ? message.blocks : [];
  const genericSources = hasGenericSources(message);
  let renderedText = false;
  let renderedRich = false;
  for (const block of blocks) {
    const resolved = resolveBlock(block);
    if (resolved === null) continue;
    if (resolved.type === "text") {
      if (resolved.text.trim()) {
        renderMarkdown(container, resolved.text);
        renderedText = true;
      }
      continue;
    }
    if (resolved.type === "image") {
      if (genericSources) continue;
      const url = sourceUrl(resolved.url, undefined, true);
      if (url === null || seen.has(url)) continue;
      seen.add(url);
      container.appendChild(el("img", { class: "block-image", src: url, alt: resolved.alt ?? "" }));
      renderedRich = true;
      continue;
    }
    if (resolved.type === "tool_search_result") {
      if (genericSources) continue;
      renderedRich = renderToolSearchResult(container, resolved, seen) > 0 || renderedRich;
    }
  }
  const fallback = message.content || (!renderedRich ? renderFallbackText(blocks, message.content) : "");
  if (!renderedText && fallback) {
    const text = el("div");
    renderMarkdown(text, fallback);
    container.prepend(text);
  }
}
