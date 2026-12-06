/** IDs canoniques issus exclusivement du repository autorisé, jamais du LLM. */
export type SearchStrategyHit = Readonly<{ recordId: string; strategyId: string }>;
export type SearchCandidate = Readonly<{ recordId: string; score: number }>;
export type SearchOutcome =
  | { status: "ok" | "empty"; candidates: readonly SearchCandidate[] }
  | { status: "degraded"; candidates: readonly SearchCandidate[] }
  | { status: "denied"; candidates: readonly [] };
