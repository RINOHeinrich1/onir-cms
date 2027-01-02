import { describe, expect, it } from "vitest";
import { resolvePortableWebhookConfig } from "@/application/use-cases/chatbot-bundle/portable-webhook-shape";
import { previewWebhooks } from "@/application/use-cases/project-bundle/preview-webhooks";
import { transferSlots } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import type { ProjectBundle } from "@/domain/project-bundle/contracts";
import {
  adjustMonitoring,
  DESTINATION_SLOT,
  monitoringSummary,
} from "@/domain/project-bundle/project-monitoring";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { operationalFixture } from "./helpers/project-operational";

function base() {
  const b = operationalFixture();
  b.spec.webhooks = [];
  b.spec.dependencies.secrets = [];
  const result = parseProjectBundle(JSON.stringify(b));
  if (!result.ok) throw Error(JSON.stringify(result.issues));
  return result.bundle;
}
const transfer = { kind: "transfer", key: "reservation-demo", fields: ["nom"] };
describe("L3 — vente, indicateurs et transmission", () => {
  it("ajoute un seul webhook portable, désactivé et sans URL ni contenu implicite", () => {
    const b = base();
    const next = adjustMonitoring(b, transfer, true, "reservation-demo");
    if (!next) throw Error("Pas de proposition");
    expect(next.spec.project).toBe(b.spec.project);
    expect(b.spec.webhooks).toHaveLength(0);
    const parsed = parseProjectBundle(JSON.stringify(next));
    if (!parsed.ok) throw Error(JSON.stringify(parsed.issues));
    const hook = parsed.bundle.spec.webhooks[0];
    if (!hook) throw Error();
    expect(hook).toMatchObject({
      enabledRequested: false,
      urlRef: DESTINATION_SLOT,
      triggers: [{ eventType: "fiche.validated" }],
      fieldMappings: [{ field: "nom" }],
    });
    expect(hook).not.toHaveProperty("url");
    const issues: string[] = [];
    const { webhooks } = previewWebhooks({
      actor: { id: "a", organizationId: "org-a", role: "admin", isSuperAdmin: false },
      spec: next.spec,
      models: [{ ref: "reservation-demo", decision: "create_review" }] as unknown as Parameters<
        typeof previewWebhooks
      >[0]["models"],
      diagnostic: (code, _path, kind) => {
        if (kind === "blocking") issues.push(code);
      },
    });
    expect(issues).toEqual([]);
    expect(webhooks[0]?.state).toBe("secrets_required");
    const native = resolvePortableWebhookConfig(
      hook,
      "/spec/webhooks/0",
      "project",
      new Map([[DESTINATION_SLOT, "https://example.org/receive"]]),
      new Map([["/spec/webhooks/0/urlRef", DESTINATION_SLOT]]),
    );
    expect(native.enabled).toBe(false);
    expect(native.fieldMappings.map((m) => m.field)).toEqual(["nom"]);
    expect(
      adjustMonitoring(next, { kind: "remove_transfer" }, true, "reservation-demo"),
    ).toBeNull();
    expect(adjustMonitoring(next, { kind: "remove_transfer" }, true)).toEqual(b);
  });
  it("refuse les fiches privées, changements d'événement, destinations et champs non autorisés", () => {
    const b = base();
    expect(adjustMonitoring(b, transfer, false)).toBeNull();
    expect(adjustMonitoring(b, transfer, true, "other")).toBeNull();
    for (const e of [
      { fields: [] },
      { fields: ["nom", "nom"] },
      { fields: ["password"] },
      { enabled: true },
      { eventType: "fiche.draft.field_filled" },
      { url: "https://example.org" },
    ])
      expect(adjustMonitoring(b, { ...transfer, ...e }, true)).toBeNull();
    const privateSpec = {
      ...b.spec,
      dependencies: {
        ...b.spec.dependencies,
        models: b.spec.dependencies.models.map((m) => ({
          ...m,
          ownershipPolicy: "owner" as const,
        })),
      },
    };
    expect(monitoringSummary(privateSpec, true).collections).toEqual([]);
  });
  it("une destination est exigée au commit uniquement et ne peut contenir de clé", () => {
    for (const value of [
      undefined,
      "http://example.org",
      "https://localhost",
      "https://127.0.0.1",
      "https://x:y@example.org",
      "https://example.org?token=private",
      "https://example.org/#secret",
    ])
      expect(() => transferSlots([DESTINATION_SLOT], value)).toThrow();
    expect(() => transferSlots([], "https://example.org")).toThrow();
    expect(transferSlots([DESTINATION_SLOT], "https://example.org/send")).toEqual([
      { ref: DESTINATION_SLOT, value: "https://example.org/send" },
    ]);
  });
  it("limite une modification de calcul à une métrique numérique et son libellé", () => {
    const b = base();
    const view = {
      ref: "sales",
      title: "Total",
      question: "Quel total ?",
      scope: [],
      visualization: null,
      parameterContractVersion: 1,
      plan: {
        dslVersion: 1,
        kind: "plan",
        plan: {
          source: { modelId: "model:ventes" },
          metrics: [{ alias: "revenu", op: "sum", arg: { kind: "field", field: "montant" } }],
          parameters: [
            {
              name: "statut",
              type: "enum",
              options: [{ value: "payee", label: "Payée" }],
              allowedSources: ["runtime"],
            },
            { name: "appUserId", type: "string", allowedSources: ["actor"] },
          ],
        },
        testVariables: {},
      },
    };
    const spec = {
      ...b.spec,
      businessViews: [view],
      attachments: [
        {
          kind: "declared",
          ref: "sales-hook",
          enabled: true,
          viewRef: "sales",
          surfaces: ["chat"],
          parameterBindings: [
            { parameter: "statut", source: "runtime" },
            { parameter: "appUserId", source: "actor" },
          ],
          runtimeDefaults: {},
          exposedColumns: ["revenu"],
        },
      ],
    } as unknown as ProjectBundle["spec"];
    const source = { ...b, spec };
    const cmd = {
      kind: "metric",
      ref: "sales",
      op: "avg",
      title: "Panier moyen",
      question: "Quel montant moyen ?",
    };
    const edited = adjustMonitoring(source, cmd, false);
    expect(edited?.spec.businessViews[0]?.plan.plan.metrics).toEqual([
      { alias: "revenu", op: "avg", arg: { kind: "field", field: "montant" } },
    ]);
    expect(edited?.spec.attachments).toBe(spec.attachments);
    expect(adjustMonitoring(source, { ...cmd, field: "autre" }, true)).toBeNull();
    expect(adjustMonitoring(source, { ...cmd, op: "sql" }, true)).toBeNull();
    const filter = { kind: "default", ref: "sales", key: "statut", value: "payee" };
    expect(adjustMonitoring(source, filter, false)?.spec.attachments[0]).toMatchObject({
      runtimeDefaults: { statut: "payee" },
    });
    expect(adjustMonitoring(source, { ...filter, value: "annulee" }, false)).toBeNull();
    expect(adjustMonitoring(source, { ...filter, key: "appUserId" }, true)).toBeNull();
  });
});
