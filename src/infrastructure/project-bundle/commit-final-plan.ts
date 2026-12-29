import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { type Actor, organizationOf } from "@/application/actor";
import { ConflictError, ForbiddenError, ValidationError } from "@/application/errors";
import type { Session } from "@/application/ports/session-repository";
import {
  type ProjectFinalCommitRoute,
  requiredFinalProjectCommitActions,
} from "@/application/use-cases/project-bundle/final-plan-permissions";
import { inspectProjectFinalPlan } from "@/application/use-cases/project-bundle/resolve-final-plan";
import type { ProjectResolutionPlan } from "@/domain/project-bundle/final-plan";
import {
  assertBundleCommitActions,
  openBundleTransaction,
  revalidateBundleCommitActor,
  sameBundleRequestMac,
} from "@/infrastructure/chatbot-bundle/commit-primitives";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { recordBundleImportAudit } from "@/infrastructure/db/chatbot-bundle-audit-repository";
import { materializeProjectFinalPlanInTransaction } from "./materialize-project-final-plan";
import {
  assertExactProjectSecretSlots,
  type ProjectFinalCommitInput,
  parseProjectFinalCommitInput,
  projectFinalCommitRequestMac,
  projectFinalPlanText,
} from "./parse-project-final-commit";
import { verifyProjectPlanReceipt } from "./plan-receipt";
import { projectPreviewDependenciesForTransaction } from "./preview-dependencies";

export type ConfirmedProjectPlan = Extract<
  ProjectResolutionPlan,
  { status: "confirmation_required" }
>;
type FinalInspection = Extract<Awaited<ReturnType<typeof inspectProjectFinalPlan>>, { ok: true }>;

export type ProjectFinalCommitMaterialization = Readonly<{
  projectId: string;
  warnings?: readonly string[];
}>;

/** C3-D2 real PostgreSQL materializer, injectable for isolated tests only. */
export type ProjectFinalCommitMaterializer = (
  context: Readonly<{
    client: PoolClient;
    actor: Actor;
    session: Session;
    plan: ConfirmedProjectPlan;
    inspection: FinalInspection;
    secretValues: ReadonlyMap<string, string>;
    input: ProjectFinalCommitInput;
  }>,
) => Promise<ProjectFinalCommitMaterialization>;

export type ProjectFinalCommitOptions = Readonly<{
  route: ProjectFinalCommitRoute;
  materialize?: ProjectFinalCommitMaterializer;
  supplied?: ReadonlyMap<string, Buffer>;
  correlationId?: string;
}>;

export type ProjectFinalCommitResult = Readonly<{
  resultVersion: 1;
  projectVersion: 1;
  projectId: string;
  planHash: string;
  operationCount: number;
  warnings: readonly string[];
  replayed: boolean;
}>;

type StoredProjectResult = Omit<ProjectFinalCommitResult, "replayed">;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const PROJECT_KEYS = [
  "resultVersion",
  "projectVersion",
  "projectId",
  "planHash",
  "operationCount",
  "warnings",
] as const;

function validateStoredProjectResult(
  value: unknown,
  expectedPlanHash: string,
  expectedProjectId: string | null,
): StoredProjectResult {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new ConflictError("Journal d'idempotence de projet invalide");
  const result = value as Record<string, unknown>;
  if (
    Object.keys(result).length !== PROJECT_KEYS.length ||
    !PROJECT_KEYS.every((key) => Object.hasOwn(result, key)) ||
    result.resultVersion !== 1 ||
    result.projectVersion !== 1 ||
    typeof result.projectId !== "string" ||
    !UUID.test(result.projectId) ||
    result.planHash !== expectedPlanHash ||
    !Number.isSafeInteger(result.operationCount) ||
    (result.operationCount as number) < 0 ||
    !Array.isArray(result.warnings) ||
    result.warnings.length > 256 ||
    result.warnings.some((warning) => typeof warning !== "string" || warning.length > 200)
  )
    throw new ConflictError("Journal d'idempotence de projet invalide");
  if (expectedProjectId !== null && result.projectId !== expectedProjectId)
    throw new ConflictError("Journal d'idempotence de projet incohérent");
  return {
    resultVersion: 1,
    projectVersion: 1,
    projectId: result.projectId,
    planHash: result.planHash,
    operationCount: result.operationCount as number,
    warnings: [...(result.warnings as string[])],
  };
}

function normalizeWarnings(warnings: readonly string[] | undefined): string[] {
  if (warnings === undefined) return [];
  if (warnings.length > 256 || warnings.some((w) => w.length > 200))
    throw new ConflictError("Diagnostics de matérialisation invalides");
  return [...warnings];
}

/** Internal C3-D1 transactional foundation. No HTTP route; no production
 * materializer is provided here. Requires the caller-supplied materializer
 * for a real D2/D3 provisioning path; tests use an isolated probe only. */
export async function commitFinalProjectPlan(
  pool: Pick<Pool, "connect">,
  actor: Actor,
  session: Session,
  rawInput: unknown,
  options: ProjectFinalCommitOptions,
): Promise<ProjectFinalCommitResult> {
  const input = parseProjectFinalCommitInput(rawInput);
  const org = organizationOf(actor);
  const secret = sessionSecret();
  const materialize = options.materialize ?? materializeProjectFinalPlanInTransaction;
  if (typeof materialize !== "function")
    throw new ValidationError("Matérialiseur de projet requis");
  const client = await pool.connect();
  let transaction = false;
  let committed = false;
  try {
    transaction = true;
    await openBundleTransaction(client, org, {
      isolation: "SERIALIZABLE READ WRITE",
      organizationLock: "UPDATE",
    });
    const current = await revalidateBundleCommitActor(client, actor, session);
    assertBundleCommitActions(
      current,
      requiredFinalProjectCommitActions({ operations: [] }, options.route, true),
      "Droits de provisionnement révoqués",
    );
    const requestMac = projectFinalCommitRequestMac(
      secret,
      { organizationId: org, actorId: current.id, sessionId: session.id },
      options.route,
      input,
      options.supplied,
    );
    const existing = await client.query<{
      request_mac: string;
      session_id: string;
      route: string;
      plan_hash: string;
      project_id: string;
      required_actions: string[];
      result: unknown;
    }>(
      `SELECT request_mac, session_id, route, plan_hash, project_id, required_actions, result
         FROM project_final_plan_commits
        WHERE organization_id = $1 AND actor_id = $2 AND idempotency_key = $3`,
      [org, current.id, input.idempotencyKey],
    );
    if (existing.rowCount === 1) {
      const row = existing.rows[0];
      if (
        !row ||
        row.session_id !== session.id ||
        row.route !== options.route ||
        row.plan_hash !== input.planHash ||
        !sameBundleRequestMac(row.request_mac, requestMac)
      )
        throw new ConflictError("Clé d'idempotence réutilisée avec une autre requête");
      assertBundleCommitActions(
        current,
        row.required_actions,
        "Droits de provisionnement révoqués",
      );
      const stored = validateStoredProjectResult(row.result, input.planHash, row.project_id);
      await revalidateBundleCommitActor(client, current, session);
      await client.query("COMMIT");
      transaction = false;
      committed = true;
      return { ...stored, replayed: true };
    }
    const duplicate = await client.query(
      "SELECT 1 FROM project_final_plan_commits WHERE organization_id = $1 AND plan_hash = $2 LIMIT 1",
      [org, input.planHash],
    );
    if (duplicate.rowCount !== 0) throw new ConflictError("Plan de projet déjà exécuté");
    if (
      !verifyProjectPlanReceipt(
        secret,
        { actor: current, sessionId: session.id, planHash: input.planHash },
        input.confirmation,
      )
    )
      throw new ForbiddenError("Preuve de confirmation invalide ou expirée");
    const db = {
      query: client.query.bind(client),
      connect(): never {
        throw new Error("Nested connection forbidden in project provisioning");
      },
      transactional: true,
    } as Pick<Pool, "query" | "connect"> & { transactional: true };
    const inspected = await inspectProjectFinalPlan(
      projectPreviewDependenciesForTransaction(db, org, true),
      current,
      session.id,
      projectFinalPlanText(input),
      options.supplied,
    );
    if (!inspected.ok) {
      if (inspected.status === 400) throw new ValidationError("Plan de projet invalide");
      throw new ConflictError("Plan de projet modifié ou non résoluble");
    }
    const plan = inspected.plan;
    if (plan.status !== "confirmation_required" || plan.planHash !== input.planHash)
      throw new ConflictError("Plan de projet modifié");
    assertExactProjectSecretSlots(plan.requiredSecretRefs, input.secretValues);
    const actions = requiredFinalProjectCommitActions(plan, options.route, true);
    assertBundleCommitActions(current, actions, "Droits de provisionnement révoqués");
    const materialized = await materialize({
      client,
      actor: current,
      session,
      plan,
      inspection: inspected,
      secretValues: input.secretValues,
      input,
    });
    if (!UUID.test(materialized.projectId))
      throw new ConflictError("Matérialisation de projet invalide");
    const stored: StoredProjectResult = {
      resultVersion: 1,
      projectVersion: 1,
      projectId: materialized.projectId,
      planHash: input.planHash,
      operationCount: plan.operations.length,
      warnings: normalizeWarnings(materialized.warnings),
    };
    await client.query(
      `INSERT INTO project_final_plan_commits
         (organization_id, actor_id, idempotency_key, session_id, route,
          request_mac, plan_hash, project_id, required_actions, result)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        org,
        current.id,
        input.idempotencyKey,
        session.id,
        options.route,
        requestMac,
        input.planHash,
        stored.projectId,
        actions,
        JSON.stringify(stored),
      ],
    );
    await recordBundleImportAudit(client, {
      organizationId: org,
      actorId: current.id,
      linkId: stored.projectId,
      correlationId: options.correlationId ?? randomUUID(),
      outcome: "committed",
      status: 201,
    });
    if (
      !verifyProjectPlanReceipt(
        secret,
        { actor: current, sessionId: session.id, planHash: input.planHash },
        input.confirmation,
      )
    )
      throw new ForbiddenError("Preuve de confirmation invalidée");
    await revalidateBundleCommitActor(client, current, session);
    await client.query("COMMIT");
    transaction = false;
    committed = true;
    return { ...stored, replayed: false };
  } catch (error) {
    if (transaction) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Connection is discarded below when its state is uncertain.
      }
    }
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      ["23505", "40001", "40P01", "55P03"].includes(String(error.code))
    )
      throw new ConflictError("Conflit concurrent de provisionnement");
    throw error;
  } finally {
    client.release(!committed);
  }
}
