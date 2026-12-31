import { describe, expect, it } from "vitest";
import { ConflictError, ValidationError } from "@/application/errors";
import { pageTemplateRecommendations } from "@/application/use-cases/project-creation/template-pagination";
import {
  compareTemplateVersions,
  rankProjectTemplateRecommendations,
  selectLatestTemplateEntries,
} from "@/domain/project-bundle/template-recommendations";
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

function catalogEntry(input: {
  publisherId?: string;
  key: string;
  name: string;
  version: string;
  compatibility?: "compatible" | "incompatible";
}): ProjectTemplateCatalogEntry {
  return {
    publisherId: input.publisherId ?? "onirtech",
    key: input.key,
    version: input.version,
    name: input.name,
    description: "",
    origin: "platform",
    templateId: `${input.key}`,
    versionId: `${input.key}@${input.version}`,
    manifestSha256: null,
    recommendation: null,
    catalogRevision: null,
    healthStatus: null,
    technical: null,
    selectable: true,
    diagnostics: [],
    knowledge: "descriptive_only",
    availability: "installed",
    compatibility: input.compatibility ?? "compatible",
    installationAllowed: true,
  };
}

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
  it("regroupe par (publisher, nom normalisé) et garde la dernière version compatible", () => {
    const rows = [
      catalogEntry({
        key: "chatbot-atelier",
        name: "Chatbot Atelier — Spin Product",
        version: "2.4.0",
      }),
      catalogEntry({
        key: "chatbot-atelier",
        name: "Chatbot Atelier — Spin Product",
        version: "2.6.0",
      }),
      catalogEntry({
        key: "kaze-a",
        name: "Atelier Kaze — Portfolio",
        version: "1.0.0",
        publisherId: "atelier-kaze",
      }),
      catalogEntry({
        key: "kaze-b",
        name: "Atelier Kaze — Portfolio",
        version: "1.1.3",
        publisherId: "atelier-kaze",
      }),
      catalogEntry({
        key: "kaze-c",
        name: "Atelier Kaze — Portfolio",
        version: "1.1.2",
        publisherId: "atelier-kaze",
      }),
      catalogEntry({
        key: "kaze-b",
        name: "Atelier Kaze — Portfolio",
        version: "2.0.0",
        publisherId: "atelier-kaze",
        compatibility: "incompatible",
      }),
    ];
    const selected = selectLatestTemplateEntries(rows);
    expect(selected.map((row) => `${row.publisherId}:${row.name}:${row.version}`).sort()).toEqual([
      "atelier-kaze:Atelier Kaze — Portfolio:1.1.3",
      "onirtech:Chatbot Atelier — Spin Product:2.6.0",
    ]);
    expect(compareTemplateVersions("2.10.0", "2.9.0")).toBe(1);
    expect(compareTemplateVersions("2.0.0", "2.0.0-rc.1")).toBe(1);
  });

  it("lie le curseur au mode latest/all", () => {
    const first = pageTemplateRecommendations(entries, revisionId, null, "latest");
    expect(first.page.versions).toBe("latest");
    expect(() =>
      pageTemplateRecommendations(entries, revisionId, first.page.nextCursor, "all"),
    ).toThrow(ConflictError);
  });
});
