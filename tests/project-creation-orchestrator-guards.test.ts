import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import { ConflictError, ValidationError } from "@/application/errors";
import type { ProjectCreationFlow } from "@/application/ports/project-creation-flow-store";
import type { Session } from "@/application/ports/session-repository";
import {
  commitProjectCreation,
  composeProjectCreation,
  getProjectCreation,
  type ProjectCreationOrchestratorDependencies,
  resolveProjectCreation,
} from "@/application/use-cases/project-creation/project-creation-orchestrator";

const flowId = "00000000-0000-4000-8000-000000000001";
const stateToken = "00000000-0000-4000-8000-000000000002";
const otherToken = "00000000-0000-4000-8000-000000000003";
const actor: Actor = {
  id: "00000000-0000-4000-8000-000000000004",
  organizationId: "00000000-0000-4000-8000-000000000005",
  role: "admin",
  isSuperAdmin: false,
};
const session = { id: "00000000-0000-4000-8000-000000000006" } as Session;

function fixture(overrides: Partial<ProjectCreationFlow> = {}) {
  const flow: ProjectCreationFlow = {
    id: flowId,
    stateToken,
    organizationId: actor.organizationId as string,
    actorId: actor.id,
    authSessionId: session.id,
    request: "Un assistant simple",
    useExistingResources: false,
    idempotencyKey: "creation-key",
    status: "plan_ready",
    revisionId: null,
    revisionNumber: null,
    revisionDigest: null,
    generationHash: null,
    rendering: null,
    selectedTemplate: null,
    planBasisHash: null,
    planHash: null,
    choices: [],
    commitIdempotencyKey: "00000000-0000-4000-8000-000000000007",
    projectId: null,
    errorCode: null,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
  const get = vi.fn(async () => flow);
  const update = vi.fn();
  const commit = vi.fn();
  // Intentionally no generation or preview adapters: preconditions must
  // reject before accessing them (including before billing any LLM call).
  const deps = {
    flows: { get, update },
    commit,
  } as unknown as ProjectCreationOrchestratorDependencies;
  return { deps, get, update, commit };
}

describe("R2 authoritative workflow transitions", () => {
  it("refuses an empty confirmation body before calling the provisioner", async () => {
    const { deps, commit } = fixture();
    await expect(commitProjectCreation(deps, actor, session, flowId, {})).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(commit).not.toHaveBeenCalled();
  });

  it("rejects a confirmation from an older tab", async () => {
    const { deps, update, commit } = fixture();
    await expect(
      commitProjectCreation(deps, actor, session, flowId, { expectedState: otherToken }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(update).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });

  it("does not accept a stale composition or choice resolution", async () => {
    const { deps, update } = fixture();
    await expect(
      composeProjectCreation(deps, actor, flowId, { expectedState: otherToken }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      resolveProjectCreation(deps, actor, session, flowId, { expectedState: otherToken }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(update).not.toHaveBeenCalled();
  });

  it("returns an already created project without provisioning again", async () => {
    const projectId = "00000000-0000-4000-8000-000000000008";
    const { deps, update, commit } = fixture({ status: "created", projectId });
    const result = await commitProjectCreation(deps, actor, session, flowId, {
      expectedState: otherToken,
    });
    expect(result.project).toMatchObject({ id: projectId, activationPath: "/liens" });
    await expect(
      composeProjectCreation(deps, actor, flowId, { expectedState: stateToken }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(update).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });

  it("expose un blocage de galerie lisible sans promouvoir un brouillon bloqué", async () => {
    const { deps, update } = fixture({
      status: "composed",
      generationHash: "a".repeat(64),
      rendering: "template",
    });
    const extended = deps as unknown as Record<string, unknown>;
    extended.framing = { revisions: { getCurrent: async () => null } };
    extended.generation = {
      store: {
        find: async () => ({
          status: "blocked",
          specValid: true,
          bundle: null,
          coverage: {
            blocking: [
              {
                code: "mandatory_contract_unbound",
                path: "/coverage/mandatoryContracts/gallery",
              },
            ],
            capabilities: [],
          },
          diagnostics: [],
          reusedResources: [],
        }),
      },
    };
    const real = await getProjectCreation(extended as never, actor, flowId, session.id);
    expect(real.composition?.ready).toBe(false);
    expect(real.composition?.blockers.join(" ")).toContain(
      "La liaison de données obligatoire « gallery »",
    );
    expect(update).not.toHaveBeenCalled();
  });
});
