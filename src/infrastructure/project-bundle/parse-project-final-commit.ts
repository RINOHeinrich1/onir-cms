import { createHash } from "node:crypto";
import { ValidationError } from "@/application/errors";
import {
  assertExactSecretSlots,
  parseSecretSlotValues,
} from "@/application/use-cases/chatbot-bundle/secret-slots";
import type { ProjectFinalCommitRoute } from "@/application/use-cases/project-bundle/final-plan-permissions";
import type { ProjectDecisionChoice } from "@/domain/project-bundle/decision-draft";
import type { ProjectPlanReceipt } from "@/domain/project-bundle/final-plan";
import {
  bundleRequestMacFromParts,
  sameBundleRequestMac,
} from "@/infrastructure/chatbot-bundle/commit-primitives";
import { parseProjectFinalRequest } from "./parse-project-decision-request";

const PLAN_HASH = /^sha256:[a-f0-9]{64}$/;
const IDEMPOTENCY_KEY = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const PROOF = /^[a-f0-9]{64}$/;
const COMMIT_ROUTES: readonly ProjectFinalCommitRoute[] = ["bundle_import", "ai_creation"];
const COMMIT_KEYS = [
  "bundle",
  "choices",
  "basisHash",
  "planHash",
  "confirmation",
  "idempotencyKey",
  "secretValues",
] as const;
type ObjectValue = Record<string, unknown>;
const object = (value: unknown): value is ObjectValue =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export type ProjectFinalCommitInput = Readonly<{
  bundleText: string;
  choices: readonly ProjectDecisionChoice[];
  basisHash: string;
  planHash: string;
  confirmation: ProjectPlanReceipt;
  idempotencyKey: string;
  secretValues: ReadonlyMap<string, string>;
}>;

export type ProjectFinalCommitScope = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
}>;

/** Strict internal commit contract. No local identity, permission, operation,
 * target, plan or receipt supplied outside the dedicated fields is accepted. */
export function parseProjectFinalCommitInput(raw: unknown): ProjectFinalCommitInput {
  if (
    !object(raw) ||
    !Object.keys(raw).every((key) => (COMMIT_KEYS as readonly string[]).includes(key)) ||
    !COMMIT_KEYS.every((key) => Object.hasOwn(raw, key)) ||
    typeof raw.planHash !== "string" ||
    !PLAN_HASH.test(raw.planHash) ||
    typeof raw.basisHash !== "string" ||
    !PLAN_HASH.test(raw.basisHash) ||
    typeof raw.idempotencyKey !== "string" ||
    !IDEMPOTENCY_KEY.test(raw.idempotencyKey) ||
    !object(raw.confirmation) ||
    Object.keys(raw.confirmation).length !== 2 ||
    typeof raw.confirmation.expiresAt !== "string" ||
    raw.confirmation.expiresAt.length > 32 ||
    typeof raw.confirmation.proof !== "string" ||
    !PROOF.test(raw.confirmation.proof)
  )
    throw new ValidationError("Enveloppe de commit de projet invalide");
  const secretValues = parseSecretSlotValues(raw.secretValues);
  if (secretValues === null) throw new ValidationError("Enveloppe de commit de projet invalide");
  const final = parseProjectFinalRequest(
    JSON.stringify({
      bundle: raw.bundle,
      choices: raw.choices,
      basisHash: raw.basisHash,
      confirmPlanHash: raw.planHash,
    }),
  );
  if (!final.ok) throw new ValidationError("Enveloppe de commit de projet invalide");
  return {
    bundleText: final.input.bundleText,
    choices: final.input.choices,
    basisHash: final.input.basisHash ?? raw.basisHash,
    planHash: raw.planHash,
    confirmation: {
      expiresAt: raw.confirmation.expiresAt,
      proof: raw.confirmation.proof,
    },
    idempotencyKey: raw.idempotencyKey,
    secretValues,
  };
}

export function projectFinalPlanText(input: ProjectFinalCommitInput): string {
  return JSON.stringify({
    bundle: JSON.parse(input.bundleText) as unknown,
    choices: input.choices,
    basisHash: input.basisHash,
    confirmPlanHash: input.planHash,
  });
}

/** Canonical evidence of bytes actually supplied to this request. Declared
 * package/asset digests in the bundle are never used as authority. */
export function suppliedBytesFingerprint(
  supplied?: ReadonlyMap<string, Buffer>,
): [string, number, string][] {
  if (!supplied || supplied.size === 0) return [];
  return [...supplied.entries()]
    .map(([ref, bytes]): [string, number, string] => [
      ref,
      bytes.byteLength,
      createHash("sha256").update(bytes).digest("hex"),
    ])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Domain-separated from the historical V1 import MAC. Session-, route- and
 * supplied-bytes-scoped; receipt is excluded like V1 so an already-committed
 * success can replay after receipt expiry without becoming a new request. */
export function projectFinalCommitRequestMac(
  secret: string,
  scope: ProjectFinalCommitScope,
  route: ProjectFinalCommitRoute,
  input: ProjectFinalCommitInput,
  supplied?: ReadonlyMap<string, Buffer>,
): string {
  if (
    !COMMIT_ROUTES.includes(route) ||
    !input.bundleText ||
    !PLAN_HASH.test(input.planHash) ||
    !PLAN_HASH.test(input.basisHash)
  )
    throw new Error("Invalid project commit input");
  const choices = [...input.choices].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const slots = [...input.secretValues].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return bundleRequestMacFromParts(secret, [
    "onir.project.final.commit.request.v1",
    scope.organizationId,
    scope.actorId,
    scope.sessionId,
    route,
    input.idempotencyKey,
    input.planHash,
    input.basisHash,
    JSON.parse(input.bundleText) as unknown,
    choices,
    slots,
    suppliedBytesFingerprint(supplied),
  ]);
}

export function sameProjectFinalCommitRequestMac(a: string, b: string): boolean {
  return sameBundleRequestMac(a, b);
}

export function assertExactProjectSecretSlots(
  requiredRefs: readonly string[],
  values: ReadonlyMap<string, string>,
): void {
  assertExactSecretSlots(
    requiredRefs.map((ref) => ({ ref })),
    values,
    "Slots de provisionnement incomplets ou inattendus",
  );
}
