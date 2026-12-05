import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoardUI } from "../src/ui/board.js";

// DOM minimaliste pour tester l'identité des nœuds et le texte, sans simuler
// le réseau ou prétendre valider la lecture effective des médias.
class Node {
  constructor(tag) { this.tagName = tag; this.className = ""; this.childNodes = []; this.textContent = ""; this.parent = null; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { return this.parent?.childNodes[this.parent.childNodes.indexOf(this) + 1] ?? null; }
  append(...nodes) { for (const n of nodes) this.insertBefore(n, null); }
  appendChild(n) { this.append(n); return n; }
  prepend(n) { this.insertBefore(n, this.firstChild); }
  remove() { if (this.parent) { this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1); this.parent = null; } }
  insertBefore(n, ref) { if (n === ref) return; n.remove(); const i = ref === null ? this.childNodes.length : this.childNodes.indexOf(ref); assert.ok(i >= 0); this.childNodes.splice(i, 0, n); n.parent = this; }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  replaceChildren(...nodes) { for (const node of [...this.childNodes]) node.remove(); this.append(...nodes); }
  pause() { this.paused = true; }
  querySelectorAll(selector) {
    if (selector.includes(",")) return selector.split(",").flatMap((part) => this.querySelectorAll(part.trim()));
    return this.childNodes.flatMap((n) => {
      const match = selector.startsWith(".") ? n.className.split(" ").includes(selector.slice(1)) : n.tagName === selector;
      return [...(match ? [n] : []), ...n.querySelectorAll(selector)];
    });
  }
  setAttribute(key, value) { this[key] = value; }
  addEventListener() {}
}
globalThis.document = { createElement: (tag) => new Node(tag) };
globalThis.location = { origin: "https://cms.example" };
const video = { key: "v", label: "Vidéo", type: "file", value: "/api/chat/source-resource?t=test", mime: "video/mp4" };
const source = { id: "s", modelKey: "arbitrary", label: "Fiche", fields: [video, { key: "x", label: "Valeur", type: "number", value: 0 }] };
const message = { id: "m", content: "Réponse", sources: [source], medias: [], sourceEnrichment: "pending" };

test("tableau générique : même lecteur pendant enrichissement, pause et terminal", () => {
  const board = createBoardUI({});
  board.render(message);
  const player = board.el.querySelector("video");
  assert.ok(player);
  assert.equal(player.controls, true);
  assert.equal(board.hasContent, true);
  assert.ok(board.el.querySelector(".source-pending"));
  board.render({ ...message, sources: [source, { ...source, id: "s2", fields: [{ key: "t", label: "Texte", type: "text", value: "Complément" }] }], sourceEnrichment: "completed" });
  assert.equal(board.el.querySelector("video"), player);
  assert.equal(board.el.querySelectorAll(".source-card").length, 2);
  assert.equal(board.el.querySelector(".source-pending"), null);
  board.pause();
  assert.equal(player.paused, true);
  board.clear();
  assert.equal(board.el.querySelector("video"), null);
  assert.equal(board.hasContent, false);
});
test("pas de repli implicite sur la galerie globale, historique sélectionné conservé", () => {
  const board = createBoardUI({});
  board.render({ id: "m0", content: "Texte", medias: [] }, { photos: [{ url: "https://gallery.example/a.jpg" }], liens: [{ url: "https://gallery.example" }] });
  assert.equal(board.hasContent, false);
  assert.equal(board.el.querySelector("img"), null);
  assert.equal(board.el.querySelector("a"), null);
  board.render({ id: "m1", medias: [{ type: "photo", url: "https://cdn.example/a.jpg", libelle: "Photo" }, { type: "lien", url: "https://cdn.example/doc", libelle: "Documentation" }], knowledge: [{ titre: "Ancienne connaissance", ref: "k1" }] });
  assert.equal(board.hasContent, true);
  assert.ok(board.el.querySelector("img"));
  assert.ok(board.el.querySelector("a"));
  assert.ok(board.el.querySelector(".know"));
});
test("doublons exacts supprimés, liens distincts conservés, URL dangereuses refusées", () => {
  const board = createBoardUI({});
  const url = "https://cdn.example/a.jpg";
  board.render({ id: "m", sources: [{ ...source, fields: [{ key: "i", label: "Image", type: "image", value: url }] }], medias: [{ type: "photo", url }, { type: "photo", url: url + "?v=2" }, { type: "lien", url: "javascript:alert(1)" }] });
  assert.equal(board.el.querySelectorAll("img").length, 2);
  assert.equal(board.el.querySelectorAll("a").length, 1); // accès à l'image structurée
});
test("navigation vers un autre message : lecteur précédent mis en pause et retiré", () => {
  const board = createBoardUI({});
  board.render(message);
  const player = board.el.querySelector("video");
  board.render({ ...message, id: "other", sourceEnrichment: "empty", sources: [] });
  assert.equal(player.paused, true);
  assert.equal(board.el.querySelector("video"), null);
  assert.equal(board.el.querySelector(".source-pending"), null);
});
