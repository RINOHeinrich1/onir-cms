import { expect, it } from "vitest";
import { normalizeSources, renderSources, resourceKind, scalarText, sourceUrl, updateSources } from "../src/sources.js";

const fields = [
  { key: "name", label: "Nom", type: "text", value: "<script>danger</script>" },
  { key: "price", label: "Prix", type: "number", value: 42, unit: "Ar" },
  { key: "available", label: "Disponible", type: "boolean", value: false },
  { key: "photo", label: "Photo", type: "image", value: "https://example.test/photo.png" },
  { key: "audio", label: "Audio", type: "file", mime: "audio/wav", value: "https://example.test/audio.wav" },
  { key: "video", label: "Vidéo", type: "file", mime: "video/mp4", value: "https://example.test/video.mp4" },
  { key: "document", label: "Document", type: "file", mime: "application/pdf", value: "https://example.test/doc.pdf" },
  { key: "opaque", label: "Fichier", type: "file", mime: "application/octet-stream", value: "https://example.test/opaque.glb" },
  { key: "url", label: "Site", type: "url", value: ["https://example.test/site", "javascript:alert(1)"] },
  { key: "children", label: "Composants", type: "tableau_de_fiches", value: [{ modelKey: "child", label: "Sous-fiche", fields: [{ key: "name", label: "Nom", type: "text", value: "Enfant" }] }] },
];
const sources = [{ id: "f1", modelKey: "custom", label: "Fiche", fields }];

it("rend les champs scalaires, listes, sous-fiches et binaires sans HTML injecté", () => {
  const root = renderSources(sources);
  expect(root.textContent).toContain("42 Ar");
  expect(root.textContent).toContain("Non");
  expect(root.textContent).toContain("Enfant");
  expect(root.textContent).toContain("<script>danger</script>");
  expect(root.querySelector("script")).toBeNull();
  expect(root.querySelector("img").getAttribute("loading")).toBe("lazy");
  expect(root.querySelector("audio").getAttribute("preload")).toBe("none");
  expect(root.querySelector("video").getAttribute("preload")).toBe("none");
  expect(root.querySelector('a[href="https://example.test/doc.pdf"]')).not.toBeNull();
  expect(root.querySelector('a[href="https://example.test/opaque.glb"]')).not.toBeNull();
  expect(root.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(root.textContent).toContain("Ressource indisponible");
});

it("préserve les lecteurs inchangés puis retire les sources absentes du snapshot", () => {
  const root = renderSources(sources);
  const player = root.querySelector("audio");
  updateSources(root, JSON.parse(JSON.stringify(sources)));
  expect(root.querySelector("audio")).toBe(player);
  expect(root.querySelectorAll("audio")).toHaveLength(1);
  updateSources(root, []);
  expect(root.children).toHaveLength(0);
  expect(root.hidden).toBe(true);
});

it("n'autorise pas les API internes non prévues ni les schémas dangereux", () => {
  const base = "https://host.test";
  for (const url of ["javascript:alert(1)", "data:text/html,evil", "//example.test/x", "/api/private", "/api", "/api/chat/source-resource", "https://host.test/api/private", "https://user:pass@example.test/x"]) {
    expect(sourceUrl(url, base)).toBeNull();
  }
  expect(sourceUrl("/api/chat/source-resource?t=abc", base)).toBe("https://host.test/api/chat/source-resource?t=abc");
  expect(resourceKind({ type: "file", mime: "video/mp4" }, "https://host.test/api/chat/source-resource?t=abc&extension=glb")).toBe("link");
});

it("conserve zéro et false, ignore les valeurs non supportées", () => {
  const groups = normalizeSources([{ id: "x", fields: [{ key: "n", type: "number", value: 0 }, { key: "b", type: "boolean", value: false }, { key: "bad", value: {} }] }]);
  expect(groups[0].fields.map((field) => field.values[0])).toEqual([0, false]);
  expect(scalarText({ type: "date" }, "2026-12-09")).toBe("09/12/2026");
});
