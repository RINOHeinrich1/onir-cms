import { describe, expect, it } from "vitest";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

function fixture() {
  // Mutations intentionally include invalid types to exercise the text boundary.
  return JSON.parse(JSON.stringify(example));
}
function check(bundle: unknown, code: string) {
  const result = parseBundle(JSON.stringify(bundle));
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.issues.map((issue) => issue.code)).toContain(code);
}
function fileFixture() {
  const b = fixture();
  b.dependencies.models[0].definition.fields.push({
    name: "photo",
    label: "Photo",
    type: "file",
    required: false,
    file: { accept: ["image/png"], maxFiles: 1, maxBytes: 1024 },
  });
  b.dependencies.assets.push({
    ref: "photo-demo",
    kind: "fiche_resource",
    fileName: "photo.png",
    mime: "image/png",
    sizeBytes: 512,
    sha256: "a".repeat(64),
  });
  b.records[0].data.photo = { $asset: "photo-demo" };
  return b;
}
function nestedFixture() {
  const b = fixture();
  const child = {
    ...structuredClone(b.dependencies.models[0].definition),
    key: "adresse-demo",
    fields: [{ name: "ville", label: "Ville", type: "text", required: true }],
  };
  delete child.retrieval;
  b.dependencies.models.push({
    ...structuredClone(b.dependencies.models[0]),
    ref: "adresse-demo",
    definition: child,
  });
  b.dependencies.models[0].definition.fields.push({
    name: "adresse",
    label: "Adresse",
    type: "fiche",
    ficheKey: "adresse-demo",
    required: false,
  });
  b.records[0].data.adresse = { ville: "Antananarivo" };
  return b;
}

describe("Chatbot Bundle B01.B2 — real parser and record validation", () => {
  it("accepts the hotel without rewriting it", () => {
    expect(parseBundle(JSON.stringify(example))).toEqual({ ok: true, bundle: example });
  });
  it("rejects additional root properties", () => {
    check({ ...example, organizationId: "other" }, "schema_invalid");
  });
  it("rejects dates with invalid format", () => {
    const b = fixture();
    b.metadata.exportedAt = "not-a-date";
    check(b, "schema_invalid");
  });
  it("does not coerce a string into a boolean", () => {
    const b = fixture();
    b.chatbot.channels.page.enabled = "true";
    check(b, "schema_invalid");
  });
  it("rejects invalid number field values", () => {
    const b = fixture();
    b.records[0].data.prix = "gratuit";
    check(b, "record_data_invalid");
  });
  it("rejects absent required fields", () => {
    const b = fixture();
    delete b.records[0].data.nom;
    check(b, "record_data_invalid");
  });
  it("rejects unknown qualification status", () => {
    const b = fixture();
    b.records[0].qualificationStatusKey = "inconnu";
    check(b, "record_status_invalid");
  });
  it("accepts nested data against current child definitions", () => {
    const b = nestedFixture();
    expect(parseBundle(JSON.stringify(b))).toEqual({ ok: true, bundle: b });
  });
  it("rejects extra keys in nested data", () => {
    const b = nestedFixture();
    b.records[0].data.adresse.secret = "not in definition";
    check(b, "unknown_record_field");
  });
  it("rejects missing nested required data", () => {
    const b = nestedFixture();
    b.records[0].data.adresse = {};
    check(b, "record_data_invalid");
  });
  it("rejects invalid optional nested array shapes", () => {
    const b = nestedFixture();
    b.dependencies.models[0].definition.fields.at(-1).type = "tableau_de_fiches";
    check(b, "record_value_invalid");
  });
  it("accepts asset markers without persisting validation placeholders", () => {
    const b = fileFixture();
    expect(parseBundle(JSON.stringify(b))).toEqual({ ok: true, bundle: b });
  });
  it("rejects missing file assets", () => {
    const b = fileFixture();
    b.records[0].data.photo.$asset = "absent";
    check(b, "missing_ref");
  });
  it("rejects wrong asset kinds", () => {
    const b = fileFixture();
    b.dependencies.assets[0].kind = "template_param";
    check(b, "asset_kind_mismatch");
  });
  it("rejects oversized declared files", () => {
    const b = fileFixture();
    b.dependencies.assets[0].sizeBytes = 2048;
    check(b, "asset_constraints_invalid");
  });
  it("rejects invalid MIME", () => {
    const b = fileFixture();
    b.dependencies.assets[0].mime = "application/pdf";
    check(b, "asset_constraints_invalid");
  });
  it("rejects native resource keys", () => {
    const b = fileFixture();
    b.records[0].data.photo = "orgs/other/fiche-resources/x.png";
    check(b, "nonportable_resource");
  });
  it("rejects known signed resource URLs", () => {
    const b = fileFixture();
    b.records[0].data.photo = "https://example.invalid/photo.png?X-Amz-Signature=secret";
    check(b, "nonportable_resource");
  });
  it("rejects archive traversal paths", () => {
    const b = fileFixture();
    b.dependencies.assets[0].archivePath = "assets/../photo.png";
    check(b, "asset_path_invalid");
  });
  it("requires a frozen child snapshot for a historical composite record", () => {
    const b = nestedFixture();
    const definition = structuredClone(b.dependencies.models[0].definition);
    delete definition.retrieval;
    b.dependencies.modelVersions.push({
      ref: "chambre-history",
      modelRef: "chambre-demo",
      sourceVersion: 9,
      definition,
    });
    b.records[0].modelVersionRef = "chambre-history";
    check(b, "historical_subsnapshot_required");
  });
  it("preserves a frozen historical child despite a changed current model", () => {
    const b = nestedFixture();
    const root = b.dependencies.models[0].definition;
    const child = b.dependencies.models.at(-1).definition;
    const definition = structuredClone(root);
    delete definition.retrieval;
    b.dependencies.modelVersions.push({
      ref: "chambre-history",
      modelRef: "chambre-demo",
      sourceVersion: 9,
      definition,
    });
    b.records[0].modelVersionRef = "chambre-history";
    const snapshot = (model: typeof root) => ({
      key: model.key,
      label: model.label,
      description: model.description,
      fields: structuredClone(model.fields),
      statuses: model.statuses,
      renderTemplate: model.renderTemplate,
      systemPrompt: "",
    });
    b.records[0].definitionSnapshot = {
      ...snapshot(root),
      sourceModelRef: "chambre-demo",
      sourceModelVersionRef: "chambre-history",
      subFiches: [snapshot(child)],
    };
    child.fields[0].name = "nouvelle_ville";
    expect(parseBundle(JSON.stringify(b))).toEqual({ ok: true, bundle: b });
  });
  it("rejects a resource marker with extra properties", () => {
    const b = fileFixture();
    b.records[0].data.photo.extra = "unexpected";
    check(b, "invalid_asset_marker");
  });
  it("rejects more files than allowed", () => {
    const b = fileFixture();
    b.records[0].data.photo = [{ $asset: "photo-demo" }, { $asset: "photo-demo" }];
    check(b, "asset_constraints_invalid");
  });
});
