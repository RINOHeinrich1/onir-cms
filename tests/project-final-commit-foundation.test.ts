import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ValidationError } from "@/application/errors";
import { parseCommitImportInput } from "@/application/use-cases/chatbot-bundle/parse-import-input";
import { requiredFinalProjectCommitActions } from "@/application/use-cases/project-bundle/final-plan-permissions";
import { importRequestMac } from "@/infrastructure/chatbot-bundle/import-request-mac";
import {
  parseProjectFinalCommitInput,
  projectFinalCommitRequestMac,
  projectFinalPlanText,
  projectPlanHashColumn,
  sameProjectFinalCommitRequestMac,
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

  it("separates V1 and project request MACs, binds session and ignores receipt-only changes", () => {
    const parsed = parseProjectFinalCommitInput(envelope());
    const project = projectFinalCommitRequestMac("secret-key", scope, parsed);
    expect(project).toMatch(/^[a-f0-9]{64}$/);
    expect(sameProjectFinalCommitRequestMac(project, project)).toBe(true);
    expect(
      sameProjectFinalCommitRequestMac(
        project,
        projectFinalCommitRequestMac(
          "secret-key",
          { ...scope, sessionId: "other-session" },
          parsed,
        ),
      ),
    ).toBe(false);
    expect(
      projectFinalCommitRequestMac("secret-key", scope, {
        ...parsed,
        secretValues: new Map([["slot-a", "secret-value-b"]]),
      }),
    ).not.toBe(project);
    expect(
      projectFinalCommitRequestMac(
        "secret-key",
        scope,
        parseProjectFinalCommitInput(
          envelope({
            confirmation: { expiresAt: new Date(0).toISOString(), proof: "d".repeat(64) },
          }),
        ),
      ),
    ).toBe(project);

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
    const v1 = importRequestMac(
      "secret-key",
      { organizationId: scope.organizationId, actorId: scope.actorId },
      v1Input,
    );
    expect(project).not.toBe(v1);
    expect(
      projectFinalCommitRequestMac("secret-key", scope, {
        ...parsed,
        choices: [],
        secretValues: new Map(),
      }),
    ).not.toBe(project);
  });

  it("derives permissions from the server route and reconstructed operations", () => {
    const base = {
      operations: [
        {
          subject: { kind: "configuration" as const },
          action: "materialize_configuration" as const,
        },
      ],
    };
    const imported = requiredFinalProjectCommitActions(base, "bundle_import");
    const ai = requiredFinalProjectCommitActions(base, "ai_creation");
    expect(imported).toContain("links:import");
    expect(imported).toContain("links:create");
    expect(ai).toContain("links:create");
    expect(ai).not.toContain("links:import");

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
  });

  it("maps the exact project plan digest to the existing 64-hex journal column", () => {
    expect(projectPlanHashColumn(planHash)).toBe("a".repeat(64));
    expect(() => projectPlanHashColumn("a".repeat(64))).toThrow();
  });
});
