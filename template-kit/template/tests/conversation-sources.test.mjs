import assert from "node:assert/strict";
import { test } from "node:test";
import { messageRenderSignature, messageSourceCards, safeSourceUrl } from "../src/conversation-sources.js";

const source = (fields) => ({ id: "f1", modelKey: "custom_products", label: "Article", fields });
const field = (type, value, extra = {}) => ({ key: type, label: type, type, value, ...extra });
const photo = "/api/chat/source-resource?t=mock";
const medias = [{ type: "photo", libelle: "ancienne", url: photo }];

test("typed fields are independent of the model key and retain units and booleans", () => {
  const cards = messageSourceCards({ sources: [source([field("image", photo), field("number", 0, { unit: "Ar" }), field("checkbox", false), field("url", "https://example.org"), field("file", "https://example.org/a.pdf")])], medias });
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].fields.map((f) => f.kind), ["image", "text", "text", "link", "file"]);
  assert.equal(cards[0].fields[1].text, "0 Ar");
  assert.equal(cards[0].fields[2].text, "false");
});
test("supports nested rows, multiple files, MIME and unknown opaque formats", () => {
  const cards = messageSourceCards({ sources: [source([field("tableau_de_fiches", [{ label: "Annexe", fields: [field("file", [photo, "https://example.org/x"], { mime: "audio/mpeg" }), field("file", photo, { mime: "application/octet-stream" })] }])])] });
  assert.deepEqual(cards[0].fields[0].children[0].fields.map((f) => f.kind), ["audio", "audio", "file"]);
});
test("no unsafe or reconstructed resource URL", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,test", "//bad.example/x", "/admin", "/\\bad.example", "https://u:p@bad.example/x", "onir-resource:abc", "https://example.org/\nx"]) assert.equal(safeSourceUrl(url), null);
  assert.equal(safeSourceUrl(photo), photo);
  assert.equal(safeSourceUrl("https://example.org/x"), "https://example.org/x");
});
test("generic source wins; historical media fallback only for absent generic contract", () => {
  assert.equal(messageSourceCards({ medias }).length, 1);
  assert.deepEqual(messageSourceCards({ sources: [], medias }), []);
  assert.deepEqual(messageSourceCards({ sourceEnrichment: "pending", medias }), []);
  assert.deepEqual(messageSourceCards({ sourceEnrichment: "empty", medias }), []);
});
test("invalid fields do not render objects or unsafe links", () => {
  assert.deepEqual(messageSourceCards({ sources: [source([field("url", "javascript:bad"), field("text", { private: "no" }), field("image", null)])] }), []);
});
test("same message changes signature when sources or enrichment change", () => {
  const initial = { id: "m", role: "assistant", content: "Texte", at: "now", medias: [], sourceEnrichment: "pending" };
  assert.notEqual(messageRenderSignature(initial), messageRenderSignature({ ...initial, sourceEnrichment: "empty" }));
  assert.notEqual(messageRenderSignature(initial), messageRenderSignature({ ...initial, sources: [source([field("image", photo)])] }));
});
