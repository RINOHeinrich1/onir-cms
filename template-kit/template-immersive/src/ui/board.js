// Tableau HTML : sources de la réponse sélectionnée, sans dépendance métier.
import { h } from "../lib/dom.js";
import { normalizeSources, sourceResourceUrls, sourceUrl } from "../lib/sources.js";
import { updateSources } from "./source-renderer.js";

export function createBoardUI({ openMedia }) {
  const sources = h("div", { class: "source-list", hidden: "" });
  const legacy = h("div", { class: "board-legacy", hidden: "" });
  const empty = h("div", { class: "empty", text: "Aucun complément" });
  const el = h("div", { class: "board" }, [h("h2", { text: "Tableau" }), sources, legacy, empty]);
  let hasContent = false;
  let messageId = null;
  let signature = null;
  let legacySignature = null;

  function pause() {
    for (const media of el.querySelectorAll("video, audio")) media.pause();
  }

  function clear() {
    pause();
    updateSources(sources, {});
    legacy.replaceChildren();
    legacy.hidden = true;
    empty.hidden = false;
    messageId = null;
    signature = null;
    legacySignature = null;
    hasContent = false;
  }

  function render(asst, { locale = "fr" } = {}) {
    const id = asst?.id ?? null;
    if (messageId !== id) clear();
    messageId = id;
    const message = asst ?? {};
    const normalized = normalizeSources(message.sources);
    const nextSignature = JSON.stringify([locale, normalized, message.sourceEnrichment]);
    if (nextSignature !== signature) {
      updateSources(sources, message, locale);
      signature = nextSignature;
    }

    // Les anciens médias et connaissances effectivement rattachés au message
    // restent visibles. Les ressources globales de galerie ne sont PAS une
    // sélection conversationnelle ; l'album et la bibliothèque les gardent.
    const seen = sourceResourceUrls(normalized);
    const medias = Array.isArray(message.medias) ? message.medias : [];
    const knowledge = Array.isArray(message.knowledge) ? message.knowledge : [];
    const photos = [], links = [];
    for (const entry of medias) {
      const url = sourceUrl(entry?.url, undefined, true);
      if (!url || seen.has(url)) continue;
      if (entry.type !== "photo" && entry.type !== "lien") continue;
      seen.add(url);
      (entry.type === "photo" ? photos : links).push({ url, label: entry.libelle ?? "Ressource" });
    }
    const nextLegacySignature = JSON.stringify([photos, links, knowledge]);
    if (nextLegacySignature !== legacySignature) {
      const zones = [];
      if (photos.length) zones.push(h("div", { class: "zone" }, [h("div", { class: "zt", text: "Images" }), ...photos.map((photo) => h("img", { class: "bimg", src: photo.url, alt: photo.label, loading: "lazy" }))]));
      if (knowledge.length) zones.push(h("div", { class: "zone" }, [h("div", { class: "zt", text: "Connaissances" }), ...knowledge.map((item) => h("div", { class: "know" }, [h("span", { class: "t", text: item?.titre ?? "(sans titre)" }), h("span", { class: "ref", text: item?.ref ?? "" })]))]));
      if (links.length) zones.push(h("div", { class: "zone" }, [h("div", { class: "zt", text: "Liens" }), ...links.map((entry) => {
        const anchor = h("a", { class: "link", href: entry.url, text: entry.label, target: "_blank", rel: "noopener noreferrer" });
        if (openMedia) anchor.addEventListener("click", (event) => { event.preventDefault(); openMedia(entry.url); });
        return anchor;
      })]));
      legacy.replaceChildren(...zones);
      legacy.hidden = zones.length === 0;
      legacySignature = nextLegacySignature;
    }
    hasContent = normalized.length > 0 || photos.length > 0 || links.length > 0 || knowledge.length > 0;
    empty.hidden = hasContent || message.sourceEnrichment === "pending";
  }

  return { el, render, clear, pause, get hasContent() { return hasContent; } };
}
