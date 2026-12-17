import type { Fiche } from "@/domain/entities/fiche";
import type { SearchCandidate } from "@/domain/search-v2/search-candidate";
import type { SearchCatalog, SearchObservedField } from "@/domain/search-v2/search-catalog";
import type { SearchPlanError } from "@/domain/search-v2/search-errors";
import type { ValidatedSearchPlan } from "@/domain/search-v2/search-plan";

/** Exclusivement construit après les gardes existants du chat (capability,
 * session, consentement, OTP, quotas). Jamais désérialisé depuis le client/LLM.
 * Le repository vérifie à nouveau l'appartenance et les droits persistés.
 */
export type SearchTurnIdentity = Readonly<{
  organizationId: string;
  linkId: string;
  conversationId: string;
  configId: string;
  channelId: "page" | "widget";
  modelId: string;
  /** Snapshot used by the conversation projection; mismatch fails closed. */
  expectedModelVersion?: number;
  expectedSource?: import("@/domain/entities/chatbot-information").ChatbotDataSource;
}>;

export type SearchReadErrorCode =
  | "UNAUTHORIZED"
  | "STALE_SCOPE"
  | "NO_SEARCH_FIELDS"
  | "INVALID_BUDGET"
  | "BUSY"
  | "TIMEOUT"
  | "ABORTED"
  | "DB_ERROR"
  | "INVALID_CANDIDATES"
  | "HYDRATION_TOO_LARGE";
export type SearchReadFailure = Readonly<{ ok: false; code: SearchReadErrorCode }>;
export type SearchReadResult<T> = Readonly<{ ok: true; value: T }> | SearchReadFailure;
export type SearchSample = Readonly<{ field: string; values: readonly string[] }>;

/** Autorisation explicite délivrée côté serveur, non dérivée de fieldUsage.
 * Pas de configuration persistée ni d'activation par défaut dans B2.
 */
export type SearchSampleApproval = Readonly<{
  organizationId: string;
  modelId: string;
  providerApproved: true;
  fields: readonly string[];
}>;

export type SearchObservation = Readonly<{
  modelLabel: string;
  description: string;
  intent: string;
  fields: readonly SearchObservedField[];
  samples: readonly SearchSample[];
  maxCandidates: number;
}>;
export type SearchReadContextClass = Readonly<{
  id: string;
  label: string;
  aliases: readonly string[];
  description: string;
}>;
export type SearchReadContext = Readonly<{
  catalog: SearchCatalog;
  observation: SearchObservation;
  maxCandidates: number;
  maxResults: number;
  classes?: readonly SearchReadContextClass[];
}>;
export type SearchCandidateBatch = Readonly<{ candidates: readonly SearchCandidate[] }>;
export type SearchExecutionResult =
  | SearchReadResult<SearchCandidateBatch>
  | Readonly<{ ok: false; code: "INVALID_PLAN"; errors: readonly SearchPlanError[] }>;

/** Un objet par tour, un seul modèle pilote, pas de transaction pendant l'IA.
 * Contextes et lots sont des capacités locales vérifiées par l'adapter.
 */
export interface SearchV2Reader {
  observe(identity: SearchTurnIdentity): Promise<SearchReadResult<SearchReadContext>>;
  /** Relit les autorisations avant de transmettre à nouveau le catalogue au LLM. */
  recheck(context: SearchReadContext): Promise<SearchReadResult<void>>;
  search(
    context: SearchReadContext,
    plan: ValidatedSearchPlan,
    mode?: "combined" | "separate",
  ): Promise<SearchExecutionResult>;
  /** Search V3 : intention extraite (mots-clés indépendants). */
  searchV3?(
    context: SearchReadContext,
    intent: import("@/domain/search-v3/search-intent").ValidatedSearchV3Intent,
  ): Promise<SearchExecutionResult>;
  searchV4?(
    context: SearchReadContext,
    intent: import("@/domain/search-v4/search-intent").ValidatedSearchV4Intent,
  ): Promise<SearchExecutionResult>;
  pauseBudget?(): void;
  resumeBudget?(): void;
  hydrate(
    context: SearchReadContext,
    batches: readonly SearchCandidateBatch[],
    ids: readonly string[],
    fields?: readonly string[],
  ): Promise<SearchReadResult<readonly Fiche[]>>;
}
