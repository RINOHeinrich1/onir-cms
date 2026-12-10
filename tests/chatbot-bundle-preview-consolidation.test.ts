import { describe, expect, it } from "vitest";
import { publicDiagnosticPath } from "@/application/use-cases/chatbot-bundle/preview-diagnostic-path";
import { renamePortableModels } from "@/application/use-cases/chatbot-bundle/rename-models";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import {
  issuePreviewReceipt,
  PREVIEW_TTL_MS,
  verifyPreviewReceipt,
} from "@/infrastructure/chatbot-bundle/preview-receipt";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

type TestField = {
  name: string;
  label: string;
  type: string;
  required: boolean;
  ficheKey?: string;
  [key: string]: unknown;
};
type TestDefinition = {
  key: string;
  label?: string;
  description?: string;
  fields: TestField[];
  subFiches?: TestDefinition[];
  [key: string]: unknown;
};
type TestRecord = {
  ref: string;
  modelRef: string;
  definitionSnapshot?: TestDefinition;
  [key: string]: unknown;
};
type TestBundle = {
  dependencies: {
    models: { ref: string; definition: TestDefinition }[];
    modelVersions: { ref: string; modelRef: string; definition: TestDefinition }[];
  };
  chatbot: { config: { fiches: TestDefinition[]; systemPrompt: string } };
  records?: TestRecord[];
  webhooks?: unknown[];
};

const actor = { id: "a", organizationId: "org", role: "admin" as const, isSuperAdmin: false };
const context = { actor, sessionId: "session", planHash: "a".repeat(64) };
const secret = "test-only-secret";
const now = 1_800_000_000_000;

describe("B03.D-bis consolidation", () => {
  it("authenticates the short expiry without authorizing commit", () => {
    const receipt = issuePreviewReceipt(secret, context, now);
    expect(verifyPreviewReceipt(secret, context, receipt, now + 1)).toBe(true);
    expect(verifyPreviewReceipt(secret, context, receipt, now + PREVIEW_TTL_MS)).toBe(false);
    expect(
      verifyPreviewReceipt(
        secret,
        context,
        { ...receipt, expiresAt: new Date(now + PREVIEW_TTL_MS + 1).toISOString() },
        now + 10,
      ),
    ).toBe(false);
    for (const changed of [
      { ...context, actor: { ...actor, organizationId: "other" } },
      { ...context, actor: { ...actor, id: "other" } },
      { ...context, actor: { ...actor, role: "marketeur" as const } },
      { ...context, sessionId: "other" },
      { ...context, planHash: "b".repeat(64) },
    ])
      expect(verifyPreviewReceipt(secret, changed, receipt, now)).toBe(false);
    expect(verifyPreviewReceipt("wrong-key", context, receipt, now)).toBe(false);
    expect(
      verifyPreviewReceipt(
        secret,
        context,
        { ...receipt, expiresAt: new Date(now + 1_000).toISOString() },
        now,
      ),
    ).toBe(false);
    expect(verifyPreviewReceipt(secret, context, { proof: "a".repeat(64) }, now)).toBe(false);
  });
  it("returns static diagnostic paths without arbitrary keys", () => {
    expect(publicDiagnosticPath("/webhooks/0/auth")).toBe("/webhooks/0/auth");
    expect(publicDiagnosticPath("/records/0/data/private-token~1abc")).toBe("/records/0/data");
    expect(publicDiagnosticPath("/chatbot/channels/page/params/secret-value")).toBe(
      "/chatbot/channels/page/params",
    );
  });

  function renameFixture() {
    const parsed = parseBundle(JSON.stringify(example));
    if (!parsed.ok) throw new Error("Invalid fixture");
    const bundle = parsed.bundle as unknown as TestBundle;
    const model = bundle.dependencies.models.find((entry) => entry.ref === "reservation-demo");
    const version = bundle.dependencies.modelVersions[0];
    const collection = bundle.chatbot.config.fiches[0];
    if (!model || !version || !collection) throw new Error("Invalid fixture");
    const linkedFields = [
      {
        name: "linked",
        label: "Lié",
        type: "fiche" as const,
        required: false,
        ficheKey: "chambre-demo",
      },
      {
        name: "linked-many",
        label: "Liés",
        type: "tableau_de_fiches" as const,
        required: false,
        ficheKey: "chambre-demo",
      },
    ];
    model.definition.fields.push(...linkedFields);
    version.definition.fields.push(...linkedFields);
    collection.fields.push(...linkedFields);
    collection.subFiches = [
      {
        key: "reservation-child",
        label: "Enfant",
        description: "",
        intent: "Enfant",
        fields: [],
        renderTemplate: "x",
        instructions: "",
      },
    ];
    const snapshot = {
      key: "reservation-demo",
      label: "Instantané",
      description: "",
      fields: linkedFields,
      statuses: [],
      renderTemplate: "x",
      systemPrompt: "",
      subFiches: [
        {
          key: "reservation-child",
          label: "Enfant",
          description: "",
          fields: [],
          renderTemplate: "x",
          systemPrompt: "",
        },
      ],
    };
    bundle.records?.push({
      ref: "reservation-record",
      modelRef: "reservation-demo",
      data: {},
      scope: { mode: "none" },
      definitionSnapshot: snapshot,
    } as never);
    return { parsed, bundle, snapshot };
  }

  it("renames current and historical definitions without renaming collection keys or webhook scope", () => {
    const parsed = parseBundle(JSON.stringify(example));
    if (!parsed.ok) throw new Error("Invalid fixture");
    const renamed = renamePortableModels(
      parsed,
      [{ ref: "reservation-demo", key: "reservation-importee" }],
      [],
    );
    const result = renamed.document as typeof example;
    expect(
      result.dependencies.models.find((m) => m.ref === "reservation-demo")?.definition.key,
    ).toBe("reservation-importee");
    expect(result.dependencies.modelVersions[0]?.definition.key).toBe("reservation-importee");
    expect(result.chatbot.config.fiches[0]?.key).toBe("reservation-demo");
    expect(result.webhooks).toEqual(example.webhooks);
    expect(result.chatbot.config.systemPrompt).toBe(example.chatbot.config.systemPrompt);
    expect(parseBundle(JSON.stringify(result)).ok).toBe(true);
    expect(() =>
      renamePortableModels(parsed, [{ ref: "reservation-demo", key: "chambre-demo" }], []),
    ).toThrow();
    expect(() =>
      renamePortableModels(
        parsed,
        [{ ref: "reservation-demo", key: "reservation-importee" }],
        ["reservation-demo"],
      ),
    ).toThrow();
  });
  it("renames parent and child definitions, fiche and tableau fields, and record snapshots", () => {
    const { parsed } = renameFixture();
    const renamed = renamePortableModels(
      parsed,
      [{ ref: "reservation-demo", key: "reservation-importee" }],
      [],
    );
    const result = renamed.document as TestBundle;
    const model = result.dependencies.models.find((entry) => entry.ref === "reservation-demo");
    const version = result.dependencies.modelVersions[0];
    const collection = result.chatbot.config.fiches[0];
    const record = result.records?.find((entry) => entry.ref === "reservation-record");
    expect(model?.definition.key).toBe("reservation-importee");
    expect(version?.definition.key).toBe("reservation-importee");
    expect(collection?.key).toBe("reservation-demo");
    expect(model?.definition.fields.find((field) => field.name === "linked")?.ficheKey).toBe(
      "chambre-demo",
    );
    expect(collection?.subFiches?.[0]?.key).toBe("reservation-child");
    expect(record?.definitionSnapshot?.key).toBe("reservation-importee");
    expect(record?.definitionSnapshot?.subFiches?.[0]?.key).toBe("reservation-child");
    expect(result.webhooks).toEqual(example.webhooks);
    expect(result.chatbot.config.systemPrompt).toBe(example.chatbot.config.systemPrompt);
  });
  it("supports multiple independent renames and updates structured references", () => {
    const { parsed } = renameFixture();
    const renamed = renamePortableModels(
      parsed,
      [
        { ref: "reservation-demo", key: "reservation-importee" },
        { ref: "chambre-demo", key: "chambre-importee" },
      ],
      [],
    );
    const result = renamed.document as TestBundle;
    const model = result.dependencies.models.find((entry) => entry.ref === "reservation-demo");
    expect(model?.definition.fields.find((field) => field.name === "linked")?.ficheKey).toBe(
      "chambre-importee",
    );
    expect(
      result.chatbot.config.fiches[0]?.fields.find((field) => field.name === "linked")?.ficheKey,
    ).toBe("chambre-importee");
  });
  it("refuses ambiguous historical and record snapshots", () => {
    const first = renameFixture();
    const version = (first.parsed.bundle as unknown as TestBundle).dependencies.modelVersions[0];
    if (!version) throw new Error("Invalid fixture");
    version.definition.key = "other";
    expect(() =>
      renamePortableModels(
        first.parsed,
        [{ ref: "reservation-demo", key: "reservation-importee" }],
        [],
      ),
    ).toThrow();

    const second = renameFixture();
    const record = (second.parsed.bundle as unknown as TestBundle).records?.find(
      (entry: TestRecord) => entry.ref === "reservation-record",
    );
    if (!record?.definitionSnapshot) throw new Error("Invalid fixture");
    record.definitionSnapshot.key = "other";
    expect(() =>
      renamePortableModels(
        second.parsed,
        [{ ref: "reservation-demo", key: "reservation-importee" }],
        [],
      ),
    ).toThrow();
  });
  it("rejects arbitrary dynamic keys and keeps only schema positions", () => {
    expect(publicDiagnosticPath("/records/0/data/name")).toBe("/records/0/data");
    expect(publicDiagnosticPath("/chatbot/channels/page/params/type")).toBe(
      "/chatbot/channels/page/params",
    );
    expect(publicDiagnosticPath("/dependencies/models/0/definition/fields/0/name")).toBe(
      "/dependencies/models/0/definition/fields/0/name",
    );
    expect(publicDiagnosticPath("/dependencies/models/0/definition/not-a-property")).toBe(
      "/dependencies/models/0/definition",
    );
    expect(publicDiagnosticPath("/webhooks/0/auth")).toBe("/webhooks/0/auth");
  });
  function validSubSnapshotFixture() {
    const bundle = structuredClone(example) as unknown as TestBundle;
    const collection = bundle.chatbot.config.fiches[0];
    if (!collection) throw new Error("Invalid fixture");
    collection.subFiches = [
      {
        key: "chambre-demo",
        label: "Sous-fiche",
        description: "",
        intent: "Sous-fiche",
        fields: [],
        renderTemplate: "x",
        instructions: "",
      },
    ];
    return bundle;
  }

  it("renames a collection sub-snapshot with real Ajv before and after", () => {
    const bundle = validSubSnapshotFixture();
    const before = parseBundle(JSON.stringify(bundle));
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const renamed = renamePortableModels(
      before,
      [{ ref: "chambre-demo", key: "chambre-importee" }],
      [],
    );
    const after = parseBundle(JSON.stringify(renamed.document));
    expect(after.ok).toBe(true);
    const result = renamed.document as TestBundle;
    expect(result.chatbot.config.fiches[0]?.key).toBe("reservation-demo");
    expect(result.chatbot.config.fiches[0]?.subFiches?.[0]?.key).toBe("chambre-importee");
  });

  it("renames nested collection sub-snapshots with real Ajv before and after", () => {
    const bundle = validSubSnapshotFixture();
    const collection = bundle.chatbot.config.fiches[0];
    if (!collection?.subFiches?.[0]) throw new Error("Invalid fixture");
    collection.subFiches[0].key = "reservation-child";
    collection.subFiches[0].subFiches = [
      {
        key: "chambre-demo",
        label: "Petite-fiche",
        description: "",
        intent: "Petite-fiche",
        fields: [],
        renderTemplate: "x",
        instructions: "",
      },
    ];
    const before = parseBundle(JSON.stringify(bundle));
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const renamed = renamePortableModels(
      before,
      [{ ref: "chambre-demo", key: "chambre-importee" }],
      [],
    );
    const after = parseBundle(JSON.stringify(renamed.document));
    expect(after.ok).toBe(true);
    const result = renamed.document as TestBundle;
    expect(result.chatbot.config.fiches[0]?.key).toBe("reservation-demo");
    expect(result.chatbot.config.fiches[0]?.subFiches?.[0]?.key).toBe("reservation-child");
    expect(result.chatbot.config.fiches[0]?.subFiches?.[0]?.subFiches?.[0]?.key).toBe(
      "chambre-importee",
    );
  });

  it("renames a record collection snapshot with real Ajv before and after", () => {
    const bundle = validSubSnapshotFixture();
    const collection = bundle.chatbot.config.fiches[0];
    const snapshot = {
      key: "chambre-demo",
      label: "Instantané",
      description: "",
      fields: [],
      renderTemplate: "x",
      systemPrompt: "",
      subFiches: [
        {
          key: "reservation-demo",
          label: "Sous-instantané",
          description: "",
          fields: [],
          renderTemplate: "x",
          systemPrompt: "",
        },
      ],
    };
    bundle.records?.push({
      ref: "record-snapshot",
      modelRef: "chambre-demo",
      data: {},
      scope: { mode: "none" },
      definitionSnapshot: snapshot,
    } as never);
    void collection;
    const before = parseBundle(JSON.stringify(bundle));
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const renamed = renamePortableModels(
      before,
      [
        { ref: "chambre-demo", key: "chambre-importee" },
        { ref: "reservation-demo", key: "reservation-importee" },
      ],
      [],
    );
    const after = parseBundle(JSON.stringify(renamed.document));
    expect(after.ok).toBe(true);
    const result = renamed.document as TestBundle;
    const record = result.records?.find((entry) => entry.ref === "record-snapshot");
    expect(record?.definitionSnapshot?.key).toBe("chambre-importee");
    expect(record?.definitionSnapshot?.subFiches?.[0]?.key).toBe("reservation-importee");
  });

  it("renames a nested record snapshot without touching field text or values", () => {
    const bundle = validSubSnapshotFixture();
    const snapshot = {
      key: "reservation-demo",
      label: "Instantané",
      description: "Texte conservé",
      fields: [],
      renderTemplate: "{{nom}}",
      systemPrompt: "Ne pas modifier ce prompt",
      subFiches: [
        {
          key: "chambre-demo",
          label: "Sous-instantané",
          description: "",
          fields: [],
          renderTemplate: "x",
          systemPrompt: "",
          subFiches: [],
        },
      ],
    };
    bundle.records?.push({
      ref: "record-nested",
      modelRef: "reservation-demo",
      data: {},
      scope: { mode: "none" },
      definitionSnapshot: snapshot,
    } as never);
    const before = parseBundle(JSON.stringify(bundle));
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const renamed = renamePortableModels(
      before,
      [
        { ref: "reservation-demo", key: "reservation-importee" },
        { ref: "chambre-demo", key: "chambre-importee" },
      ],
      [],
    );
    const after = parseBundle(JSON.stringify(renamed.document));
    expect(after.ok).toBe(true);
    const result = renamed.document as TestBundle;
    const record = result.records?.find((entry) => entry.ref === "record-nested");
    expect(record?.definitionSnapshot?.key).toBe("reservation-importee");
    expect(record?.definitionSnapshot?.subFiches?.[0]?.key).toBe("chambre-importee");
    expect(record?.definitionSnapshot?.systemPrompt).toBe("Ne pas modifier ce prompt");
    expect(record?.definitionSnapshot?.renderTemplate).toBe("{{nom}}");
  });
});
