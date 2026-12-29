import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ValidationError } from "@/application/errors";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { parseCommitImportInput } from "@/application/use-cases/chatbot-bundle/parse-import-input";
import { requiredFinalProjectCommitActions } from "@/application/use-cases/project-bundle/final-plan-permissions";
import { importRequestMac } from "@/infrastructure/chatbot-bundle/import-request-mac";
import {
  parseProjectFinalCommitInput,
  projectFinalCommitRequestMac,
  projectFinalPlanText,
  sameProjectFinalCommitRequestMac,
  suppliedBytesFingerprint,
} from "@/infrastructure/project-bundle/parse-project-final-commit";

const bundle = JSON.parse(
  readFileSync("docs/examples/project-bundle-registered-owner-view-v1.json", "utf8"),
) as Record<string, unknown>;
const planHash = `sha256:${"a".repeat(64)}`;
const basisHash = `sha256:${"b".repeat(64)}`;
const secretValues = [{ ref: "slot-a", value: "secret-value-a" }];
function envelope(overrides: Record<string, unknown> = {}) {
  return {
    bundle,
    choices: [],
    basisHash,
    planHash,
    confirmation: { expiresAt: new Date(Date.now() + 60_000).toISOString(), proof: "c".repeat(64) },
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
    secretValues,
    ...overrides,
  };
}
const scope = {
  organizationId: "22222222-2222-4222-8222-222222222222",
  actorId: "33333333-3333-4333-8333-333333333333",
  sessionId: "44444444-4444-4444-8444-444444444444",
};

describe("C3-D1 strict internal project commit contract", () => {
  it("parses only the exact internal envelope and rejects client authority fields", () => {
    const parsed = parseProjectFinalCommitInput(envelope());
    expect(parsed.planHash).toBe(planHash);
    expect(parsed.basisHash).toBe(basisHash);
    expect(parsed.secretValues.get("slot-a")).toBe("secret-value-a");
    expect(JSON.parse(projectFinalPlanText(parsed)).confirmPlanHash).toBe(planHash);

    for (const field of [
      "organizationId",
      "actorId",
      "sessionId",
      "permissions",
      "operations",
      "targetId",
      "preview",
      "plan",
      "confirmation_override",
    ]) {
      expect(() => parseProjectFinalCommitInput(envelope({ [field]: "forbidden" }))).toThrow(
        ValidationError,
      );
    }
    for (const override of [
      { planHash: "sha256:bad" },
      { basisHash: "bad" },
      { idempotencyKey: "not-a-uuid" },
      { confirmation: { expiresAt: "x", proof: "bad" } },
      {
        secretValues: [
          { ref: "slot-a", value: "a" },
          { ref: "slot-a", value: "b" },
        ],
      },
      { secretValues: [{ ref: "__proto__", value: "a" }] },
      { choices: [{ key: basisHash, action: "unknown_action" }] },
    ])
      expect(() => parseProjectFinalCommitInput(envelope(override))).toThrow(ValidationError);
  });

  it("separates V1 and project MACs and binds session, route and actually supplied bytes", () => {
    const parsed = parseProjectFinalCommitInput(envelope());
    const bytes = new Map([["logo-png", Buffer.from("actual-bytes-v1")]]);
    const project = projectFinalCommitRequestMac(
      "secret-key",
      scope,
      "bundle_import",
      parsed,
      bytes,
    );
    expect(project).toMatch(/^[a-f0-9]{64}$/);
    expect(sameProjectFinalCommitRequestMac(project, project)).toBe(true);
    expect(
      sameProjectFinalCommitRequestMac(
        project,
        projectFinalCommitRequestMac(
          "secret-key",
          { ...scope, sessionId: "other-session" },
          "bundle_import",
          parsed,
          bytes,
        ),
      ),
    ).toBe(false);
    expect(
      projectFinalCommitRequestMac("secret-key", scope, "ai_creation", parsed, bytes),
    ).not.toBe(project);
    expect(
      projectFinalCommitRequestMac(
        "secret-key",
        scope,
        "bundle_import",
        {
          ...parsed,
          secretValues: new Map([["slot-a", "secret-value-b"]]),
        },
        bytes,
      ),
    ).not.toBe(project);
    expect(
      projectFinalCommitRequestMac(
        "secret-key",
        scope,
        "bundle_import",
        parsed,
        new Map([["logo-png", Buffer.from("actual-bytes-v2")]]),
      ),
    ).not.toBe(project);
    expect(
      projectFinalCommitRequestMac(
        "secret-key",
        scope,
        "bundle_import",
        parsed,
        new Map([["logo-png", Buffer.from("actual-bytes-v1-longer")]]),
      ),
    ).not.toBe(project);
    expect(
      projectFinalCommitRequestMac(
        "secret-key",
        scope,
        "bundle_import",
        parseProjectFinalCommitInput(
          envelope({
            confirmation: { expiresAt: new Date(0).toISOString(), proof: "d".repeat(64) },
          }),
        ),
        bytes,
      ),
    ).toBe(project);
    expect(suppliedBytesFingerprint(bytes)).toEqual([
      ["logo-png", 15, expect.stringMatching(/^[a-f0-9]{64}$/)],
    ]);
    expect(
      suppliedBytesFingerprint(
        new Map([
          ["b", Buffer.from("b")],
          ["a", Buffer.from("a")],
        ]),
      ),
    ).toEqual(
      suppliedBytesFingerprint(
        new Map([
          ["a", Buffer.from("a")],
          ["b", Buffer.from("b")],
        ]),
      ),
    );
    expect(suppliedBytesFingerprint()).toEqual([]);

    const v1Document = readFileSync("public/chatbot-bundles/chatbot-bundle-inform-v1.json", "utf8");
    const v1Input = parseCommitImportInput({
      bundle: v1Document,
      bindingOptions: {},
      dataOptions: {},
      webhookOptions: {},
      planHash: "e".repeat(64),
      confirmation: parsed.confirmation,
      idempotencyKey: parsed.idempotencyKey,
      secretValues: [],
    });
    const v1Scope = { organizationId: scope.organizationId, actorId: scope.actorId };
    const v1 = importRequestMac("secret-key", v1Scope, v1Input);
    expect(project).not.toBe(v1);
    const legacyParts = [
      "onir.bundle.import.request.v1",
      v1Scope.organizationId,
      v1Scope.actorId,
      v1Input.idempotencyKey,
      v1Input.planHash,
      v1Input.preview,
      [],
    ];
    const historical = createHmac("sha256", "secret-key")
      .update(canonicalBundleJson(legacyParts))
      .digest("hex");
    expect(v1).toBe(historical);
  });

  it("makes every plan action explicit and blocks AI bundle import bypass", () => {
    const base = {
      operations: [
        {
          subject: { kind: "configuration" as const },
          action: "materialize_configuration" as const,
        },
      ],
    };
    const imported = requiredFinalProjectCommitActions(base, "bundle_import");
    const externalAi = requiredFinalProjectCommitActions(base, "ai_creation", true);
    const internalAi = requiredFinalProjectCommitActions(base, "ai_creation", false);
    expect(imported).toContain("links:import");
    expect(imported).toContain("links:create");
    expect(externalAi).toContain("links:create");
    expect(externalAi).toContain("links:import");
    expect(internalAi).toContain("links:create");
    expect(internalAi).not.toContain("links:import");

    const rich = {
      operations: [
        { subject: { kind: "template" as const, ref: "t" }, action: "install_template" as const },
        { subject: { kind: "record" as const, ref: "r" }, action: "create_record" as const },
        { subject: { kind: "response_ai" as const }, action: "assign_preferred_model" as const },
        {
          subject: { kind: "webhook" as const, ref: "w" },
          action: "create_webhook_disabled" as const,
        },
      ],
    };
    const actions = requiredFinalProjectCommitActions(rich, "bundle_import");
    expect(actions).toEqual(
      expect.arrayContaining([
        "visualtemplates:install",
        "links:import_data",
        "fiches_collecte:create",
        "ai:assign",
        "ai:read",
        "ai:list",
        "webhooks:create",
      ]),
    );
    expect(() =>
      requiredFinalProjectCommitActions(
        {
          operations: [{ subject: { kind: "configuration" }, action: "unknown_future_action" }],
        } as never,
        "bundle_import",
      ),
    ).toThrow("Action de plan inconnue");
  });
});
