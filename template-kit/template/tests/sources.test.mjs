import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeSources, resourceKind, scalarText, sourceResourceUrls, sourceUrl } from "../src/sources.js";
import { messageBaseSignature, messageSignature, visibleLegacyMedia } from "../src/message-view.js";

const origin = "https://cms.example";
const signed = "/api/chat/source-resource?t=test";
const field = (key, type, value, metadata = {}) => ({ key, label: key, type, value, ...metadata });
const group = (fields) => ({ id: "f1", modelKey: "arbitrary", label: "Fiche", fields });
const message = { id: "m1", role: "assistant", content: "Réponse", medias: [], at: "2026-12-05T10:00:00Z" };

test("scalaires fidèles, types inconnus, null et listes", () => {
  const [source] = normalizeSources([group([field("n", "number", 0, { unit: "kg" }), field("b", "boolean", false), field("d", "date", "2026-12-05"), field("m", "multi", ["a", "b"]), field("x", "custom", "<script>"), field("empty", "text", null), field("bad", "text", {})])]);
  assert.deepEqual(source.fields.map((f) => f.values), [[0], [false], ["2026-12-05"], ["a", "b"], ["<script>"]]);
  assert.equal(scalarText(source.fields[0], 0), "0 kg");
  assert.equal(scalarText(source.fields[1], false), "Non");
  assert.equal(scalarText(source.fields[2], "2026-12-05"), "05/12/2026");
});
test("fiches et tableaux conservent leurs groupes et ordre", () => {
  const child = { modelKey: "child", label: "Partie", fields: [field("x", "text", "a")] };
  const [source] = normalizeSources([group([field("single", "fiche", child), field("rows", "tableau_de_fiches", [child, { ...child, label: "Deuxième" }, null])])]);
  assert.equal(source.fields[0].children[0].fields[0].values[0], "a");
  assert.deepEqual(source.fields[1].children.map((x) => x.label), ["Partie", "Deuxième"]);
});
test("garde locale de récursion et limites", () => {
  const nested = { modelKey: "loop", fields: [] };
  nested.fields.push(field("text", "text", "ok"), field("loop", "fiche", nested));
  const [source] = normalizeSources([group(nested.fields)]);
  let current = source;
  for (let i = 0; i < 3; i++) current = current.fields[1].children[0];
  assert.equal(current.fields.length, 1);
  assert.equal(normalizeSources(Array(55).fill(group([field("n", "number", 1)]))).length, 50);
});
test("URL signée relative et HTTP externe, refus des URL ambiguës et privées", () => {
  assert.equal(sourceUrl(signed, origin), origin + signed);
  assert.equal(sourceUrl("https://other.example/a.pdf", origin), "https://other.example/a.pdf");
  for (const value of ["javascript:alert(1)", "data:text/html,a", "//evil.test/a", "https://user:pass@evil.test/a", "/api/fiches/resource?key=x", `${origin}/api/fiches/resource?key=x`, "/api/chat/source-resource", "/donnees", "https://evil.test/\\a", "https://evil.test/\na"]) assert.equal(sourceUrl(value, origin), null, value);
});
test("MIME natif, extension opaque, liste sans MIME", () => {
  assert.equal(resourceKind({ type: "file", mime: "video/mp4" }, origin + signed), "video");
  assert.equal(resourceKind({ type: "file", mime: "audio/ogg" }, origin + signed), "audio");
  assert.equal(resourceKind({ type: "file", mime: "image/svg+xml" }, origin + signed), "link");
  assert.equal(resourceKind({ type: "file", mime: "application/octet-stream" }, origin + signed + "&extension=glb"), "link");
  assert.equal(resourceKind({ type: "file", mime: "video/mp4" }, origin + signed + "&extension=glb"), "link");
  assert.equal(resourceKind({ type: "file" }, origin + signed), "link");
});
test("déduplication exacte des médias, sans confusion des jetons", () => {
  const sources = normalizeSources([group([field("x", "image", "https://cdn.example/a.png")])]);
  const seen = sourceResourceUrls(sources, origin);
  const m = { ...message, medias: [{ url: "https://cdn.example/a.png" }, { url: "https://cdn.example/a.png?t=2" }, { url: "javascript:alert(1)" }] };
  assert.deepEqual(visibleLegacyMedia(m, seen).map((x) => x.url), ["https://cdn.example/a.png?t=2"]);
});
test("signature détecte les sources imbriquées et les états sans changer la base", () => {
  const m = { ...message, sources: [group([field("x", "text", "a")])] };
  const next = structuredClone(m); next.sources[0].fields[0].value = "b";
  assert.notEqual(messageSignature(m), messageSignature(next));
  assert.equal(messageBaseSignature(m), messageBaseSignature(next));
});

test("un message avec sources génériques n'expose plus le legacy media", () => {
  const m = { ...message, sources: [group([field("x", "text", "a")])], medias: [{ type: "photo", url: "https://cdn.example/a.png" }] };
  assert.deepEqual(visibleLegacyMedia(m, new Set()), []);
});
test("une nouvelle source dédupliquant un média impose la réconciliation du legacy", () => {
  const m = { ...message, medias: [{ type: "photo", url: "https://cdn.example/a.png" }] };
  const next = { ...m, sources: [group([field("x", "image", "https://cdn.example/a.png")])] };
  assert.notEqual(messageBaseSignature(m), messageBaseSignature(next));
});
