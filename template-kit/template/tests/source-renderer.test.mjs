import assert from "node:assert/strict";
import { test } from "node:test";
import { updateSources } from "../src/source-renderer.js";
import { appendMessageBlocks, reconcileMessages } from "../src/message-view.js";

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
  querySelectorAll(selector) {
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
const source = { id: "a", modelKey: "arbitrary", label: "<script>", fields: [video] };
const message = { id: "m", role: "assistant", content: "Texte", medias: [], sources: [source], sourceEnrichment: "pending" };

test("groupes et lecteurs stables lors d'un enrichissement, retrait du pending", () => {
  const root = new Node("div");
  updateSources(root, message);
  const player = root.querySelector("video");
  assert.ok(player);
  assert.equal(player.controls, true);
  assert.equal(player.preload, "none");
  assert.equal(root.querySelector(".source-title").textContent, "<script>");
  assert.ok(root.querySelector(".source-pending"));
  updateSources(root, { ...message, sourceEnrichment: "completed", sources: [source, { ...source, id: "b", fields: [{ key: "x", label: "Valeur", type: "text", value: "nouvelle" }] }] });
  assert.equal(root.querySelector("video"), player);
  assert.equal(root.querySelectorAll(".source-card").length, 2);
  assert.equal(root.querySelector(".source-pending"), null);
  updateSources(root, { ...message, sourceEnrichment: "empty" });
  assert.equal(root.querySelector("video"), player);
  assert.equal(root.querySelectorAll(".source-card").length, 1);
});
test("ressource hostile, opaque et MIME absent ne créent pas de lecteur", () => {
  const root = new Node("div");
  updateSources(root, { ...message, sources: [{ ...source, fields: [
    { ...video, value: "javascript:alert(1)" },
    { ...video, value: video.value + "&extension=glb" },
    { ...video, mime: undefined, value: [video.value, "https://cdn.example/a.pdf"] },
  ] }] });
  assert.equal(root.querySelectorAll("video").length, 0);
  assert.equal(root.querySelectorAll("a").length, 3);
  assert.ok(root.querySelector(".source-unavailable"));
});
test("réconciliation de messages : même nœud, ordre et suppression", () => {
  const list = new Node("ul"), cache = new Map();
  const create = () => new Node("li");
  const update = (item, m) => { item.value = m.sourceEnrichment; };
  reconcileMessages(list, cache, [message], {}, create, update);
  const first = list.firstChild;
  const second = { ...message, id: "m2" };
  reconcileMessages(list, cache, [second, { ...message, sourceEnrichment: "completed" }], {}, create, update);
  assert.equal(list.childNodes[1], first);
  assert.equal(first.value, "completed");
  reconcileMessages(list, cache, [second], {}, create, update);
  assert.equal(cache.has("m"), false);
  assert.equal(list.childNodes.length, 1);
});
test("bloc historique image déjà présent dans une source : texte préservé", () => {
  const root = new Node("div");
  const markdown = (target, text) => { const n = new Node("p"); n.textContent = text; target.append(n); };
  const url = "https://cdn.example/a.png";
  appendMessageBlocks(root, { ...message, blocks: [{ type: "image", url }] }, markdown, new Set([url]));
  assert.equal(root.querySelector("img"), null);
  assert.equal(root.querySelector("p").textContent, "Texte");
  appendMessageBlocks(root, { ...message, blocks: [{ type: "image", url }] }, markdown, new Set());
  assert.ok(root.querySelector("img"));
});
