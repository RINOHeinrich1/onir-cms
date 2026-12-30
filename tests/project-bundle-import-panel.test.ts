// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import { resolveProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import { ProjectBundleImportPanel } from "@/components/links/ProjectBundleImportPanel";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { parseProjectFinalCommitInput } from "@/infrastructure/project-bundle/parse-project-final-commit";
import { issueProjectPlanReceipt } from "@/infrastructure/project-bundle/plan-receipt";
import {
  readFinalProjectArchive,
  readProjectCommitArchive,
} from "@/infrastructure/project-bundle/project-archive";
import { archiveOf } from "./helpers/project-operational-resolution";

const deps: ProjectPreviewDependencies = {
  parse: parseProjectBundle,
  ownershipEnabled: true,
  chatViewsEnabled: true,
  snapshot: async (_org, read) =>
    read({
      catalogue: { listVisibleVersions: async () => [], listKnownRevisions: async () => [] },
      models: { findByKey: async () => null, listVersions: async () => [] },
      access: {
        privacy: { findByTitre: async () => null },
        isProfileModelAssigned: async () => false,
      },
      bindings: { listDefaults: async () => [] },
      operational: {
        capacity: async () => ({ maxChatbots: 10, chatbotsCount: 0 }),
        checkStorageMinimum: async () => {},
        observeAi: async () => ({
          exact: "not_requested",
          response: { source: "usage_model", state: "review" },
          assistant: { source: "unconfigured", state: "mapping_required" },
          fingerprint: "fixture",
          responseTarget: { providerId: "fixture", model: "fixture" },
        }),
        storageUsage: async () => ({ max: "10000", used: "3" }),
      },
      packageEvidence: async () => null,
    }),
};
const actor = { id: "a", organizationId: "org", role: "admin", isSuperAdmin: false } as const;
const sessionId = "session";
for (const example of ["assistant", "website-catalogue", "business-monitoring"]) {
  const text = readFileSync(`docs/examples/project-bundle-${example}-v1.json`, "utf8");
  it.each(["json", "archive"])(
    `${example} preserves reviewed choices through confirmation and commit (%s)`,
    async (format) => {
      const div = document.createElement("div");
      document.body.appendChild(div);
      const root = createRoot(div);
      const requests: unknown[][] = [];
      const responses: number[] = [];
      const zip = format === "archive";
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
        const commit = url.endsWith("/commit");
        const raw = options.body;
        let body: Record<string, unknown>;
        if (typeof raw === "string") body = JSON.parse(raw);
        else {
          const bytes = Buffer.from(raw as Uint8Array);
          const end = 4 + bytes.readUInt32BE(0);
          const metadata = JSON.parse(bytes.subarray(4, end).toString());
          const archive = bytes.subarray(end);
          body = commit
            ? {
                ...metadata,
                bundle: JSON.parse(readProjectCommitArchive(archive, metadata).bundleText),
              }
            : JSON.parse(readFinalProjectArchive(archive, metadata).text);
        }
        requests.push(body.choices as unknown[]);
        if (commit) {
          parseProjectFinalCommitInput(body);
          responses.push(201);
          return Response.json(
            { projectId: "created", warnings: [], replayed: false },
            { status: 201 },
          );
        }
        const result = await resolveProjectFinalPlan(
          deps,
          actor,
          sessionId,
          JSON.stringify(body),
          undefined,
          async (planHash) =>
            issueProjectPlanReceipt("test-only-key", { actor, sessionId, planHash }),
        );
        const status = result.ok ? 200 : result.status;
        responses.push(status);
        return Response.json(result, { status });
      });
      async function click(prefix: string) {
        const button = Array.from(div.querySelectorAll("button")).find((b) =>
          b.textContent?.trim().startsWith(prefix),
        );
        if (!button) throw new Error(`Missing ${prefix}`);
        await act(async () => {
          button.click();
        });
      }
      try {
        await act(async () => {
          root.render(
            createElement(ProjectBundleImportPanel, {
              canImportData: true,
              initialText: zip ? "" : text,
              initialArchive: zip ? archiveOf(JSON.parse(text), []) : null,
            }),
          );
        });
        await click("Prévisualiser");
        await click("Valider ces choix");
        await click("Je confirme");
        expect(requests[1]?.length).toBeGreaterThan(0);
        expect(requests[2]).toEqual(requests[1]);
        expect(responses).toEqual([200, 200, 200]);
        await click("Créer le projet");
        expect(requests[3]).toEqual(requests[1]);
        expect(responses).toEqual([200, 200, 200, 201]);
        expect(div.querySelector('a[href="/liens/created/modifier"]')).not.toBeNull();
      } finally {
        await act(async () => root.unmount());
        div.remove();
        vi.unstubAllGlobals();
      }
    },
  );
}
