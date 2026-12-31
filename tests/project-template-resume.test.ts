import { expect, it, vi } from "vitest";
import {
  getProjectCreation,
  type ProjectCreationOrchestratorDependencies,
} from "@/application/use-cases/project-creation/project-creation-orchestrator";
import { importedRow } from "./helpers/project-template-catalog";

it("Garage — la reprise recalcule 12 choix sans IA, sans modifier la révision confirmée", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const request = "Landing page pour mécanicien";
  const revision = {
    id: "rev",
    status: "confirmed",
    canonicalDigest: "digest",
    revisionNumber: 1,
    request,
    brief: {
      name: "Garage",
      objective: request,
      audience: "clients",
      requestedCapabilities: ["website"],
    },
    framing: {
      feasibility: "supported",
      orientations: ["website"],
      intentions: [],
      assumptions: [],
      decisions: [],
      criteria: {
        surface: "page",
        identificationMode: "anonymous",
        requiredCapabilities: [],
        requiredContracts: [],
      },
    },
    provenance: {},
    recommendations: [],
  };
  const flow = {
    id,
    request,
    status: "confirmed",
    projectId: null,
    generationHash: null,
    revisionId: revision.id,
    revisionDigest: revision.canonicalDigest,
    stateToken: "unchanged",
  };
  const rows = Array.from({ length: 12 }, (_, index) =>
    importedRow(
      `garage-${index}`,
      {
        healthStatus: "unknown",
        ...(index < 8 ? {} : { manifest: {} }),
      },
      { name: `Garage model ${index}` },
    ),
  );
  const update = vi.fn();
  // Only read ports are available. The persisted list predates the new catalog.
  const deps = {
    flows: { get: async () => flow, update },
    framing: {
      revisions: { getCurrent: async () => revision, getById: async () => revision },
      inventory: {
        templates: { listVisibleVersions: async () => rows, listKnownRevisions: async () => [] },
      },
    },
  } as unknown as ProjectCreationOrchestratorDependencies;
  const result = await getProjectCreation(
    deps,
    { id: "admin", organizationId: "org-a", role: "admin", isSuperAdmin: false },
    id,
    "session",
  );
  expect(result.revision?.nativeRendering.available).toBe(false);
  const options = result.revision?.templateOptions ?? [];
  expect(options).toHaveLength(12);
  expect(result.revision?.templateOptionsPage).toMatchObject({
    returned: 12,
    total: 12,
    pageSize: 12,
    hasMore: false,
    nextCursor: null,
  });
  expect(options.filter((t) => t.selectable)).toHaveLength(8);
  expect(
    options.filter((t) => !t.selectable).every((t) => t.bucket === "incompatible_or_unavailable"),
  ).toBe(true);
  expect(result.stateToken).toBe(flow.stateToken);
  expect(revision.recommendations).toEqual([]);
  expect(update).not.toHaveBeenCalled();
});
