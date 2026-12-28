import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import { StorageQuotaExceededError } from "@/application/errors";
import type { ProjectAiObservation } from "@/application/ports/project-operational-preview-reader";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import rich from "../docs/examples/project-bundle-registered-owner-view-v1.json";
import { addPackage, assetParams, operationalFixture } from "./helpers/project-operational";
import { importedRow } from "./helpers/project-template-catalog";

const actor: Actor = { id: "admin-a", role: "admin", organizationId: "org-a", isSuperAdmin: false };
function setup(
  opts: {
    rows?: ReturnType<typeof importedRow>[];
    exact?: ProjectAiObservation["exact"];
    capacity?: { maxChatbots: number | null; chatbotsCount: number } | null;
    storageDenied?: boolean;
    fingerprint?: string;
    route?: ProjectAiObservation["response"];
    noReader?: boolean;
  } = {},
) {
  const observation: ProjectAiObservation = {
    exact: opts.exact ?? "one",
    response: opts.route ?? { source: "usage_model", state: "review" },
    assistant: { source: "usage_cluster", state: "review" },
    fingerprint: opts.fingerprint ?? "PRIVATE_INTERNAL_OBSERVATION",
  };
  const operational = {
    observeAi: vi.fn(async () => observation),
    capacity: vi.fn(async () =>
      opts.capacity === undefined ? { maxChatbots: 4, chatbotsCount: 1 } : opts.capacity,
    ),
    checkStorageMinimum: vi.fn(async () => {
      if (opts.storageDenied) throw new StorageQuotaExceededError("PRIVATE_STORAGE");
    }),
  };
  const run = (b: unknown, who = actor) =>
    previewProjectResolution(
      {
        parse: parseProjectBundle,
        ownershipEnabled: true,
        snapshot: async (_org, read) =>
          read({
            catalogue: {
              listVisibleVersions: async () =>
                opts.rows ?? [importedRow("catalog-test", {}, { params: assetParams })],
              listKnownRevisions: async () => [],
            },
            access: {
              privacy: { findByTitre: async () => null },
              isProfileModelAssigned: async () => false,
            },
            models: { findByKey: async () => null, listVersions: async () => [] },
            ...(opts.noReader ? {} : { operational }),
          }),
      },
      who,
      JSON.stringify(b),
    );
  const preview = async (b = operationalFixture(), who = actor) => {
    const r = await run(b, who);
    if (!r.ok) throw Error(JSON.stringify(r.issues));
    expect(r.preview.readyToProvision).toBe(false);
    expect(r.preview).not.toHaveProperty("planHash");
    return r.preview;
  };
  return { preview, run, operational };
}
const codes = (p: Awaited<ReturnType<ReturnType<typeof setup>["preview"]>>) =>
  p.diagnostics.map((d) => d.code);

describe("UI05-C2-D operational preview", () => {
  it("uses validated assets once per ref, disabled webhook, secret slot and explicit IA preference", async () => {
    const s = setup();
    const p = await s.preview();
    expect(p.operational.assets).toEqual([
      {
        ref: "logo-png",
        kind: "template_param",
        state: "bytes_required",
        uses: ["/spec/project/channels/page/params"],
      },
    ]);
    expect(p.operational.storage).toEqual({
      state: "minimum_review",
      declaredNonPackageBytes: 123,
      packagesRequireReview: false,
    });
    expect(s.operational.checkStorageMinimum).toHaveBeenCalledExactlyOnceWith("org-a", 123);
    expect(p.operational.webhooks).toEqual([
      {
        ref: "reservation-validation",
        enabledRequested: true,
        activation: "disabled_only",
        state: "secrets_required",
      },
    ]);
    expect(p.operational.secrets).toEqual([
      {
        ref: "reservation-token",
        state: "value_required",
        uses: [{ webhookRef: "reservation-validation", path: "/spec/webhooks/0/auth/tokenRef" }],
      },
    ]);
    expect(p.operational.ai.state).toBe("exact_review");
    expect(p.operational.ai.assistant.source).toBe("usage_cluster");
    expect(codes(p)).toContain("ai_response_usage_override_review_required");
    expect(codes(p)).toContain("webhook_activation_separate_confirmation_required");
    for (const secret of [
      "PRIVATE_FILENAME_C2D",
      "assets/logo.png",
      "example.invalid/reservations",
      "bundle-validation-placeholder",
      "PRIVATE_INTERNAL_OBSERVATION",
    ])
      expect(JSON.stringify(p)).not.toContain(secret);
    expect(await s.preview()).toEqual(p);
  });
  it("typed record assets count once across different records", async () => {
    const b = operationalFixture();
    const model = JSON.parse(JSON.stringify(rich.spec.dependencies.models[0]));
    model.definition.fields.push({
      name: "photo",
      label: "Photo",
      type: "file",
      required: false,
      file: { accept: ["image/png"], maxFiles: 1, maxBytes: 1024 },
    });
    b.spec.dependencies.models.push(model);
    b.spec.records = JSON.parse(JSON.stringify(rich.spec.records));
    for (const record of b.spec.records) record.data.photo = { $asset: "record-photo" };
    b.spec.dependencies.assets.push({
      ref: "record-photo",
      kind: "fiche_resource",
      fileName: "photo.png",
      mime: "image/png",
      sizeBytes: 31,
      sha256: "c".repeat(64),
    });
    const p = await setup().preview(b);
    expect(p.operational.assets[1]?.state).toBe("bytes_required");
    expect(p.operational.assets[1]?.uses).toHaveLength(2);
    expect(p.operational.storage.declaredNonPackageBytes).toBe(154);
  });
  it("unused declarations explicit review, no quota charged for unused files", async () => {
    const b = operationalFixture();
    b.spec.project.channels.page.params = { title: "title" };
    b.spec.webhooks = [];
    const s = setup();
    const p = await s.preview(b);
    expect(p.operational.assets[0]?.state).toBe("unused_review");
    expect(p.operational.secrets[0]?.state).toBe("unused_review");
    expect(s.operational.checkStorageMinimum).not.toHaveBeenCalled();
  });
  it("template exact reuse need not import package", async () => {
    const b = operationalFixture();
    addPackage(b);
    const p = await setup().preview(b);
    expect(p.operational.assets[1]?.state).toBe("package_reuse_review");
    expect(p.operational.storage.packagesRequireReview).toBe(false);
  });
  it("unresolved package requires real bytes / upload right, cannot be sized from compression", async () => {
    const b = operationalFixture();
    addPackage(b);
    const s = setup({ rows: [] });
    const p = await s.preview(b);
    expect(p.operational.assets[1]?.state).toBe("package_upload_review");
    expect(p.operational.storage.packagesRequireReview).toBe(true);
    expect(p.operational.storage.declaredNonPackageBytes).toBe(123);
    expect((await s.preview(b, { ...actor, role: "marketeur" })).operational.assets[1]?.state).toBe(
      "blocked",
    );
  });
  it.each([{ mime: "text/plain" }, { sizeBytes: 23 * 1024 * 1024 }, { customExtension: "zip" }])(
    "invalid package metadata blocked: %j",
    async (changes) => {
      const b = operationalFixture();
      addPackage(b);
      Object.assign(b.spec.dependencies.assets[1], changes);
      const p = await setup().preview(b);
      expect(p.operational.assets[1]?.state).toBe("blocked");
    },
  );
  it("rejects foreign local resource in asset parameter at parser", async () => {
    const b = operationalFixture();
    b.spec.project.channels.page.params.logo =
      "https://example.invalid/api/chat/source-resource/private";
    expect(await setup().run(b)).toMatchObject({ ok: false });
  });
  it("rejects overlarge declared assets and missing asset references prior to snapshot", async () => {
    const b = operationalFixture();
    b.spec.dependencies.assets[0].sizeBytes = 3 * 1024 * 1024;
    expect(await setup().run(b)).toMatchObject({ ok: false });
    b.spec.dependencies.assets = [];
    expect(await setup().run(b)).toMatchObject({ ok: false });
  });
  it.each([
    "https://127.0.0.1/x",
    "https://[::1]/x",
    "https://localhost/x",
    "https://example.invalid/x?api_key=PRIVATE_LITERAL",
    "http://example.invalid/x",
  ])("network or literal credentials blocked without returning URL: %s", async (url) => {
    const b = operationalFixture();
    b.spec.webhooks[0].url = url;
    const p = await setup().preview(b);
    expect(p.operational.webhooks[0]?.state).toBe("blocked");
    expect(p.operational.secrets[0]?.state).toBe("blocked");
    expect(JSON.stringify(p)).not.toContain(url);
  });
  it.each(["allowPrivateNetwork", "allowInsecureHttp", "followRedirects", "tlsVerify"])(
    "rejects insecure override: %s",
    async (field) => {
      const b = operationalFixture();
      b.spec.webhooks[0][field] = field !== "tlsVerify";
      expect((await setup().preview(b)).operational.webhooks[0]?.state).toBe("blocked");
    },
  );
  it("blocks signed local resources in webhook body", async () => {
    const b = operationalFixture();
    b.spec.webhooks[0].bodyTemplate =
      '{"url":"https://example.invalid/file?X-Amz-Signature=secret"}';
    expect((await setup().preview(b)).operational.webhooks[0]?.state).toBe("blocked");
  });
  it("allows URL and body slots only as unresolved declarations", async () => {
    const b = operationalFixture();
    const h = b.spec.webhooks[0];
    delete h.url;
    h.urlRef = "url-slot";
    delete h.bodyTemplate;
    h.bodyTemplateRef = "body-slot";
    b.spec.dependencies.secrets.push(
      { ref: "url-slot", label: "Endpoint" },
      { ref: "body-slot", label: "Corps" },
    );
    const p = await setup().preview(b);
    expect(p.operational.webhooks[0]?.state).toBe("secrets_required");
    expect(p.operational.secrets).toHaveLength(3);
    expect(JSON.stringify(p)).not.toContain("bundle-validation");
  });
  it("reader or foreign tenant body refused before operational reader", async () => {
    const s = setup();
    await expect(s.run(operationalFixture(), { ...actor, role: "lecteur" })).rejects.toThrow();
    const b = operationalFixture();
    b.spec.organizationId = "other";
    expect(await s.run(b)).toMatchObject({ ok: false });
    expect(s.operational.observeAi).not.toHaveBeenCalled();
  });
  it("marketer cannot create webhook even with project create permission", async () => {
    const p = await setup().preview(operationalFixture(), { ...actor, role: "marketeur" });
    expect(p.operational.webhooks[0]?.state).toBe("blocked");
    expect(codes(p)).toContain("webhook_permission_denied");
  });
  it("rejects slots with injected values and missing references at parser", async () => {
    const b = operationalFixture();
    b.spec.dependencies.secrets[0].value = "not-allowed";
    expect(await setup().run(b)).toMatchObject({ ok: false });
    b.spec.dependencies.secrets = [];
    expect(await setup().run(b)).toMatchObject({ ok: false });
  });
  it("required preference missing: no substitution by assistant/response cluster", async () => {
    const p = await setup({
      exact: "none",
      route: { source: "usage_cluster", state: "review" },
    }).preview();
    expect(p.operational.ai.state).toBe("blocked");
    expect(codes(p)).toContain("ai_required_no_substitution");
  });
  it("optional unavailable preference and multiple exact candidates require distinct choices", async () => {
    const b = operationalFixture();
    b.spec.project.ai.required = false;
    expect((await setup({ exact: "none" }).preview(b)).operational.ai.state).toBe(
      "alternative_review",
    );
    expect((await setup({ exact: "multiple" }).preview(b)).operational.ai.state).toBe(
      "choice_required",
    );
  });
  it("inherit without default is unqualified rather than arbitrary fallback", async () => {
    const b = operationalFixture();
    b.spec.project.ai = { mode: "inherit" };
    const p = await setup({
      exact: "not_requested",
      route: { source: "unconfigured", state: "mapping_required" },
    }).preview(b);
    expect(p.operational.ai.state).toBe("mapping_required");
  });
  it("capacity and storage limits blocked, no private quota errors returned", async () => {
    const p = await setup({
      capacity: { maxChatbots: 1, chatbotsCount: 1 },
      storageDenied: true,
    }).preview();
    expect(p.operational.capacity).toBe("blocked");
    expect(p.operational.storage.state).toBe("blocked");
    expect(JSON.stringify(p)).not.toContain("PRIVATE_STORAGE");
    expect(codes(p)).toContain("organization_chatbot_limit_reached");
  });
  it("missing observation not assumed available; fingerprint changes without local IDs", async () => {
    const p = await setup({ noReader: true }).preview();
    expect(p.operational.ai.state).toBe("mapping_required");
    expect(p.operational.storage.state).toBe("unobserved");
    expect(p.operational.capacity).toBe("unobserved");
    expect((await setup({ fingerprint: "a" }).preview()).previewHash).not.toBe(
      (await setup({ fingerprint: "b" }).preview()).previewHash,
    );
  });
});
