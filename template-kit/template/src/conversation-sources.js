// Shared page/widget presentation. Only the fields returned by the Host are rendered.
import { formatToolFieldValue } from "./blocks.js";

export function safeSourceUrl(value, legacy = false) {
  if (typeof value !== "string" || /[\\\u0000-\u0020\u007f]/.test(value)) return null;
  if (value.startsWith("/api/chat/source-resource?")) return value;
  if (legacy && /^\/api\/medias\/[a-zA-Z0-9-]+\/file\?/.test(value)) return value;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? value : null;
  } catch { return null; }
}

const nativeImage = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
const nativeAudio = new Set(["audio/mpeg", "audio/wav", "audio/ogg"]);
const nativeVideo = new Set(["video/mp4", "video/webm"]);

function resourceKind(field) {
  if (field.type === "url") return "link";
  if (field.type === "image" && (field.mime === undefined || nativeImage.has(field.mime))) return "image";
  if (nativeImage.has(field.mime)) return "image";
  if (nativeAudio.has(field.mime)) return "audio";
  if (nativeVideo.has(field.mime)) return "video";
  return "file";
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fieldsFor(fields, depth = 0, legacy = false) {
  if (!Array.isArray(fields) || depth > 3) return [];
  return fields.slice(0, 40).flatMap((field) => {
    if (!record(field) || typeof field.type !== "string") return [];
    const label = typeof field.label === "string" && field.label ? field.label : String(field.key ?? "");
    if (["fiche", "tableau_de_fiches"].includes(field.type)) {
      const rows = field.type === "fiche" ? [field.value] : field.value;
      if (!Array.isArray(rows)) return [];
      const children = rows.slice(0, 20).flatMap((row) => {
        if (!record(row)) return [];
        const fields = fieldsFor(row.fields, depth + 1, legacy);
        return fields.length ? [{ label: typeof row.label === "string" ? row.label : "", fields }] : [];
      });
      return children.length ? [{ kind: "group", label, children }] : [];
    }
    if (["image", "file", "url"].includes(field.type)) {
      const values = Array.isArray(field.value) ? field.value : [field.value];
      return values.slice(0, 50).flatMap((value) => {
        const url = safeSourceUrl(value, legacy);
        return url === null ? [] : [{ kind: resourceKind(field), label, url }];
      });
    }
    const value = field.value;
    if (value === null || value === undefined || value === "" ||
        !(typeof value === "string" || typeof value === "boolean" ||
          (typeof value === "number" && Number.isFinite(value)) ||
          (Array.isArray(value) && value.every((item) => typeof item === "string")))) return [];
    return [{ kind: "text", label, text: formatToolFieldValue(field) }];
  });
}

/** Canonical payload wins, including an explicit empty array or enrichment state. */
export function messageSourceCards(message) {
  if (Array.isArray(message.sources) || message.sourceEnrichment !== undefined) {
    return (Array.isArray(message.sources) ? message.sources : []).slice(0, 50).flatMap((source) => {
      if (!record(source)) return [];
      const fields = fieldsFor(source.fields);
      return fields.length ? [{ label: typeof source.label === "string" ? source.label : "", fields }] : [];
    });
  }
  // Existing transcripts only: no second rendering when generic sources exist.
  return (Array.isArray(message.medias) ? message.medias : []).flatMap((media) => {
    if (!record(media)) return [];
    const fields = fieldsFor([{ label: media.libelle, type: media.type === "photo" ? "image" : "url", value: media.url }], 0, true);
    return fields.length ? [{ label: "", fields }] : [];
  });
}

export function messageRenderSignature(message) {
  return JSON.stringify([message.id, message.role, message.authorName, message.content,
    message.at, message.sources, message.sourceEnrichment, message.medias]);
}

export const SOURCE_STYLE = `
  .conversation-sources { display: grid; gap: 6px; margin-top: 8px; min-width: 0; }
  .source-card { display: grid; gap: 5px; padding: 8px; border: 1px solid var(--page-border, var(--onir-border, #ddd)); border-radius: 9px; min-width: 0; overflow-wrap: anywhere; }
  .source-title { font-weight: 700; font-size: .9em; }
  .source-label { display: block; font-size: .8em; opacity: .75; }
  .source-value { display: block; white-space: pre-wrap; }
  .source-card a { color: var(--page-primary, var(--onir-primary, inherit)); text-decoration: underline; }
  .source-image { display: block; padding: 0; border: 0; background: transparent; cursor: zoom-in; max-width: 100%; }
  .source-image img { display: block; max-width: 100%; width: auto; max-height: 240px; object-fit: contain; border-radius: 7px; }
  .source-card video, .source-card audio { max-width: 100%; }
  .source-group { display: grid; gap: 5px; padding-left: 8px; }
  .source-pending { font-size: .8em; opacity: .75; }
`;

/** DOM is constructed exclusively with textContent and validated resource URLs. */
export function renderMessageSources(message, el, openMedia) {
  const cards = messageSourceCards(message);
  function renderCard(card) {
    return el("div", { class: "source-card" }, [
      card.label ? el("div", { class: "source-title", text: card.label }) : null,
      ...card.fields.map((field) => {
        if (field.kind === "group") return el("div", { class: "source-group" }, [
          el("span", { class: "source-label", text: field.label }), ...field.children.map(renderCard),
        ]);
        if (field.kind === "image") {
          const image = el("img", { src: field.url, alt: field.label, loading: "lazy" });
          return typeof openMedia === "function"
            ? el("button", { class: "source-image", type: "button", "aria-label": `Agrandir : ${field.label}`, onclick: () => openMedia(field.url) }, [image])
            : el("a", { href: field.url, target: "_blank", rel: "noopener noreferrer" }, [image]);
        }
        const link = field.url ? el("a", { href: field.url, target: "_blank", rel: "noopener noreferrer", text: field.label || field.url }) : null;
        if (field.kind === "audio" || field.kind === "video") return el("div", {}, [
          el(field.kind, { src: field.url, controls: "", preload: "none" }), link,
        ]);
        if (link) return link;
        return el("div", {}, [el("span", { class: "source-label", text: field.label }), el("span", { class: "source-value", text: field.text })]);
      }),
    ]);
  }
  const pending = message.sourceEnrichment === "pending";
  if (!cards.length && !pending) return null;
  return el("section", { class: "conversation-sources", "aria-label": "Sources de la réponse" }, [
    ...cards.map(renderCard),
    pending ? el("div", { class: "source-pending", role: "status", text: "Sources complémentaires en cours…" }) : null,
  ]);
}
