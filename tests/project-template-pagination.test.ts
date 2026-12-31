import { describe, expect, it } from "vitest";
import { ConflictError, ValidationError } from "@/application/errors";
import { pageTemplateRecommendations } from "@/application/use-cases/project-creation/template-pagination";
import { rankProjectTemplateRecommendations } from "@/domain/project-bundle/template-recommendations";
import type { ProjectTemplateCatalogEntry } from "@/domain/project-template-catalog";

const revisionId = "11111111-1111-4111-8111-111111111111";
const entries = Array.from({ length: 25 }, (_, index) => ({
  identity: {
    publisherId: "onirtech",
    key: `template-${String(index).padStart(2, "0")}`,
    version: "1.0.0",
  },
  bucket: "installed_compatible" as const,
}));

describe("pagination curseur du catalogue de templates", () => {
  it("parcourt toutes les pages sans perte ni doublon", () => {
    const first = pageTemplateRecommendations(entries, revisionId);
    expect(first.items.map((item) => item.identity.key)).toEqual(
      entries.slice(0, 12).map((item) => item.identity.key),
    );
    expect(first.page).toMatchObject({ returned: 12, total: 25, pageSize: 12, hasMore: true });
    expect(first.page.nextCursor).toEqual(expect.any(String));

    const second = pageTemplateRecommendations(entries, revisionId, first.page.nextCursor);
    expect(second.items.map((item) => item.identity.key)).toEqual(
      entries.slice(12, 24).map((item) => item.identity.key),
    );
    expect(second.page).toMatchObject({ returned: 12, total: 25, hasMore: true });

    const third = pageTemplateRecommendations(entries, revisionId, second.page.nextCursor);
    expect(third.items.map((item) => item.identity.key)).toEqual(["template-24"]);
    expect(third.page).toMatchObject({ returned: 1, total: 25, hasMore: false, nextCursor: null });
  });

  it("refuse un curseur malformé, une autre révision ou un catalogue modifié", () => {
    const first = pageTemplateRecommendations(entries, revisionId);
    expect(() => pageTemplateRecommendations(entries, revisionId, "not-a-cursor")).toThrow(
      ValidationError,
    );
    expect(() =>
      pageTemplateRecommendations(
        entries,
        "22222222-2222-4222-8222-222222222222",
        first.page.nextCursor,
      ),
    ).toThrow(ConflictError);
    const changed = [
      ...entries,
      {
        identity: { publisherId: "onirtech", key: "template-new", version: "1.0.0" },
        bucket: "installed_compatible" as const,
      },
    ];
    expect(() => pageTemplateRecommendations(changed, revisionId, first.page.nextCursor)).toThrow(
      ConflictError,
    );
  });

  it("conserve la limite par défaut de 12 recommandations et permet un classement complet", () => {
    const catalog: ProjectTemplateCatalogEntry[] = entries.map((entry) => ({
      ...entry.identity,
      origin: "platform",
      templateId: entry.identity.key,
      versionId: `${entry.identity.key}-v1`,
      manifestSha256: null,
      name: entry.identity.key,
      description: "",
      recommendation: null,
      catalogRevision: null,
      healthStatus: null,
      technical: null,
      selectable: true,
      diagnostics: [],
      knowledge: "descriptive_only",
      availability: "installed",
      compatibility: "compatible",
      installationAllowed: true,
    }));
    const input = {
      request: "site",
      brief: {
        name: "site",
        objective: "site",
        audience: "public",
        orientation: "website",
        requestedCapabilities: ["website"],
      },
      framing: { orientations: ["website"] as const, intentions: [], assumptions: [] },
    };
    expect(rankProjectTemplateRecommendations(catalog, input)).toHaveLength(12);
    expect(rankProjectTemplateRecommendations(catalog, { ...input, limit: 10_000 })).toHaveLength(
      25,
    );
  });
});
