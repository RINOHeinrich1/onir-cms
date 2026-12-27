import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { publicDiagnosticPath } from "@/application/use-cases/chatbot-bundle/preview-diagnostic-path";
import { canonicalJson } from "@/domain/business-views/parameter-contract";
import { PROJECT_BUNDLE_SCHEMA_V1 } from "@/domain/project-bundle/schema-v1";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import {
  adaptChatbotBundleV1,
  parseProjectBundle,
} from "@/infrastructure/project-bundle/parse-project-bundle";
import ecommerce from "../docs/examples/chatbot-bundle-ecommerce-search-v2-1.json";
import hotel from "../docs/examples/chatbot-bundle-hotel-v1.json";
import inform from "../docs/examples/chatbot-bundle-inform-v1.json";
import rich from "../docs/examples/project-bundle-registered-owner-view-v1.json";

function legacy() {
  // Mutable fixtures intentionally include invalid mutations at the text boundary.
  return JSON.parse(JSON.stringify(hotel));
}
function adapt(value: unknown) {
  return adaptChatbotBundleV1(JSON.stringify(value));
}
function parse(value: unknown) {
  return parseProjectBundle(JSON.stringify(value));
}
function fixture() {
  const resolved = adapt(hotel);
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.issues));
  return JSON.parse(JSON.stringify(resolved.bundle));
}
function richFixture() {
  return JSON.parse(JSON.stringify(rich));
}
function rejected(b: unknown, code: string) {
  const out = parse(b);
  expect(out).toMatchObject({ ok: false });
  if (!out.ok) expect(out.issues.map((i) => i.code)).toContain(code);
}

describe("UI05-B1 — versioned portable contract (no provisioning)", () => {
  it.each([hotel, inform, ecommerce])(
    "adapts a real historical example without mutating V1",
    (original) => {
      const input = JSON.stringify(original);
      const before = parseBundle(input);
      expect(before).toMatchObject({ ok: true, bundle: original });
      const result = adapt(original);
      expect(result).toMatchObject({ ok: true, status: "requires_resolution" });
      if (!result.ok) throw new Error(JSON.stringify(result.issues));
      const s = result.bundle.spec;
      expect(s.project).toMatchObject(original.chatbot);
      expect(s.metadata).toEqual(original.metadata);
      expect(s.records).toEqual(original.records ?? []);
      expect(s.bindings).toEqual(original.bindings ?? []);
      expect(s.webhooks).toEqual(original.webhooks ?? []);
      expect(s.dependencies.templates).toEqual(original.dependencies.templates);
      expect(s.project.registration).toEqual({ kind: "legacy_unknown" });
      expect(s.project.legacySources).toEqual({ kind: "legacy_unknown" });
      expect(s.dependencies.models.every((m) => m.ownershipPolicy === "legacy_unknown")).toBe(true);
      expect(result.diagnostics).toContainEqual({
        code: "legacy_sources_unknown",
        path: "/spec/project/legacySources",
        kind: "blocking",
      });
      expect(Object.isFrozen(result.bundle.spec.project)).toBe(true);
      expect(Object.isFrozen(result.bundle.spec.dependencies.models)).toBe(true);
      expect(parse(result.bundle)).toEqual(result);
      expect(parseBundle(JSON.stringify(result.bundle)).ok).toBe(false);
      expect(parseBundle(input)).toEqual(before);
    },
  );

  it.each(["page", "widget"])("never adapts V1 registered on %s, even disabled", (surface) => {
    const b = legacy();
    b.chatbot.channels[surface].enabled = false;
    b.chatbot.channels[surface].identificationMode = "registered";
    expect(adapt(b)).toMatchObject({
      ok: false,
      issues: [{ code: "registered_bundle_v1_unsupported" }],
    });
    // The historical structural schema remains unchanged; A1 behavior is in its existing boundaries.
    expect(parseBundle(JSON.stringify(b)).ok).toBe(true);
  });

  it("preserves activation request but cannot make a project ready", () => {
    const b = legacy();
    b.chatbot.activationRequested = true;
    const out = adapt(b);
    expect(out).toMatchObject({
      ok: true,
      status: "requires_resolution",
      bundle: { spec: { project: { activationRequested: true } } },
    });
    rejected({ ...fixture(), status: "ready" }, "schema_invalid");
  });

  it("keeps historical business view fingerprints external, without inventing a definition", () => {
    const b = legacy();
    const hash = `sha256:${"a".repeat(64)}`;
    b.bindings = [
      {
        surface: "page",
        templateRef: "starter-ui",
        contractKey: "stats",
        mode: "business_view",
        attachmentRef: "remote-view",
        contractVersion: 3,
        contractHash: hash,
        semanticHash: hash,
        policyHash: hash,
      },
    ];
    const out = adapt(b);
    expect(out).toMatchObject({
      ok: true,
      bundle: {
        spec: {
          businessViews: [],
          attachments: [
            {
              ref: "remote-view",
              kind: "external",
              contractVersion: 3,
              contractHash: hash,
              semanticHash: hash,
              policyHash: hash,
            },
          ],
        },
      },
    });
    if (!out.ok) throw new Error(JSON.stringify(out.issues));
    expect(out.diagnostics.map((d) => d.code)).toContain("binding_view_target_required");
    const mutated = JSON.parse(JSON.stringify(out.bundle));
    mutated.spec.bindings[0].policyHash = `sha256:${"b".repeat(64)}`;
    rejected(mutated, "external_view_fingerprint_mismatch");
  });

  it("expresses rich registered/owner/view/source policies, without provisioning or inferred installation", () => {
    const b = richFixture();
    const out = parse(b);
    expect(out).toMatchObject({ ok: true, status: "requires_resolution", bundle: b });
    if (!out.ok) throw new Error(JSON.stringify(out.issues));
    expect(out.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining(["local_source_targets_required", "view_catalog_validation_required"]),
    );
    expect(out.specHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    const reordered = {
      spec: Object.fromEntries(Object.entries(b.spec).reverse()),
      formatVersion: 1,
      format: "onir.project-bundle",
    };
    expect(parse(reordered)).toEqual(out);
    b.spec.project.registration.twoFactorRequired = false;
    const changed = parse(b);
    expect(changed.ok && changed.specHash).not.toBe(out.specHash);
  });

  it("supports all orientations without changing the project's native access mode", () => {
    for (const orientation of ["assistant", "website", "business-monitoring", null]) {
      const b = richFixture();
      b.spec.project.orientation = orientation;
      expect(parse(b)).toMatchObject({
        ok: true,
        bundle: {
          spec: {
            project: {
              orientation,
              type: "standard",
              channels: { page: { identificationMode: "registered" } },
            },
          },
        },
      });
    }
  });

  it("rejects unknown envelope and spec versions", () => {
    const b = richFixture();
    rejected({ ...b, formatVersion: 2 }, "schema_invalid");
    b.spec.specVersion = 2;
    rejected(b, "schema_invalid");
  });

  it("accepts a pinned template without claiming package or installation", () => {
    const b = richFixture();
    b.spec.dependencies.templates[0] = {
      ref: "starter-ui",
      publisherId: "contributor",
      key: "unknown-template",
      version: "2.0.0",
    };
    expect(parse(b)).toMatchObject({ ok: true, status: "requires_resolution" });
    b.spec.dependencies.templates[0].installed = true;
    rejected(b, "schema_invalid");
  });

  it.each([
    [
      "registration omitted",
      (b: ReturnType<typeof richFixture>) => delete b.spec.project.registration,
      "schema_invalid",
    ],
    [
      "registered unknown",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.project.registration = { kind: "legacy_unknown" };
      },
      "registered_policy_required",
    ],
    [
      "profile missing",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.project.registration.profileModelRef = null;
      },
      "registered_profile_required",
    ],
    [
      "owner profile",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.project.registration.profileModelRef = "reservation-demo";
      },
      "profile_requires_shared_model",
    ],
    [
      "owner rows",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.dependencies.models[0].ownershipPolicy = "owner";
      },
      "owner_records_not_portable",
    ],
    [
      "actor source",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.businessViews[0].plan.plan.parameters[0].allowedSources = ["runtime"];
      },
      "reserved_parameter_source",
    ],
    [
      "actor default",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.attachments[0].runtimeDefaults.appUserId = "alice";
      },
      "invalid_attachment_policy",
    ],
    [
      "actor test identity",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.businessViews[0].plan.testVariables.appUserId = "alice";
      },
      "reserved_test_variable_not_portable",
    ],
    [
      "actor binding",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.attachments[0].parameterBindings[0].source = "template";
      },
      "invalid_attachment_policy",
    ],
    [
      "TTL",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.attachments[0].cacheTtlSeconds = 3601;
      },
      "schema_invalid",
    ],
    [
      "column",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.attachments[0].exposedColumns = ["private"];
      },
      "invalid_attachment_policy",
    ],
    [
      "unknown view",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.attachments[0].viewRef = "absent";
      },
      "missing_ref",
    ],
    [
      "unknown historical version",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.businessViews[0].scope[0].modelVersionRef = "absent";
      },
      "view_scope_version_mismatch",
    ],
    [
      "native UUID source",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.businessViews[0].plan.plan.source.modelId = "1282402a-e088-4c8a-9505-c5dfbd2f358b";
      },
      "view_model_outside_scope",
    ],
    [
      "raw SQL",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.businessViews[0].plan.compiledSql = "select 1";
      },
      "schema_invalid",
    ],
    [
      "relation UUID",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.businessViews[0].plan.plan.joins = [{ relationId: "local", type: "left" }];
      },
      "nonportable_view_join",
    ],
    [
      "duplicate view",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.businessViews.push(b.spec.businessViews[0]);
      },
      "duplicate_ref",
    ],
    [
      "duplicate binding",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.bindings.push(b.spec.bindings[0]);
      },
      "duplicate_binding",
    ],
    [
      "wrong source resource",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.dependencies.sourceResources[0].kind = "media";
      },
      "source_resource_mismatch",
    ],
    [
      "version retrieval field",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.dependencies.modelVersions[0].definition.retrieval.indexFields[0].name = "absent";
      },
      "retrieval_invalid",
    ],
    [
      "session",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.sessionId = "private";
      },
      "schema_invalid",
    ],
    [
      "consumed tokens",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.project.quotas.tokensUsed = 100;
      },
      "schema_invalid",
    ],
    [
      "tenant UUID",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.project.organizationId = "private";
      },
      "schema_invalid",
    ],
    [
      "secret value",
      (b: ReturnType<typeof richFixture>) => {
        b.spec.dependencies.secrets[0].value = "private";
      },
      "schema_invalid",
    ],
  ] as const)("rejects %s", (_label, mutate, code) => {
    const b = richFixture();
    mutate(b);
    rejected(b, code);
  });

  it("rejects malformed, too deep, too large and poisoned JSON without echoing payloads", () => {
    expect(parseProjectBundle("{")).toMatchObject({
      ok: false,
      issues: [{ code: "invalid_json" }],
    });
    expect(parseProjectBundle(" ".repeat(5 * 1024 * 1024 + 1))).toMatchObject({
      ok: false,
      issues: [{ code: "bundle_too_large" }],
    });
    expect(parseProjectBundle(`${"[ ".repeat(34)}0${"]".repeat(34)}`)).toMatchObject({
      ok: false,
      issues: [{ code: "bundle_complexity" }],
    });
    expect(parseProjectBundle('{"__proto__":{"secret":"private"}}')).toMatchObject({
      ok: false,
      issues: [{ code: "unsafe_key" }],
    });
    expect(parseProjectBundle('{"x":1e999}')).toMatchObject({
      ok: false,
      issues: [{ code: "invalid_number" }],
    });
    const b = richFixture();
    b.spec.project.config.informationSources.dataSources.models["private-token-as-key"] = {
      enabled: true,
      mode: "all",
      fieldUsage: {},
    };
    const out = parse(b);
    expect(JSON.stringify(out)).not.toContain("private-token-as-key");
  });

  it("preserves the V1 diagnostic callback when passed directly to Array.map", () => {
    expect(
      ["/chatbot/label", "/chatbot/channels/page/params/private-token"].map(publicDiagnosticPath),
    ).toEqual(["/chatbot/label", "/chatbot/channels/page/params"]);
  });

  it("pins the composed schema fingerprint to require explicit review of shared definitions", () => {
    expect(
      createHash("sha256").update(canonicalJson(PROJECT_BUNDLE_SCHEMA_V1)).digest("hex"),
    ).toMatchInlineSnapshot(`"f69f8e499df51a4da5cd26969d2070487949c27a7e6d23d700a5cb62fefcd4b6"`);
  });
});
