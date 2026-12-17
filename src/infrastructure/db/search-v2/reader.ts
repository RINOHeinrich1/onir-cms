import type { Pool } from "pg";
import type {
  SearchCandidateBatch,
  SearchExecutionResult,
  SearchObservation,
  SearchReadContext,
  SearchReadResult,
  SearchSample,
  SearchTurnIdentity,
  SearchV2Reader,
} from "@/application/ports/search-v2-reader";
import {
  parseRetrieval,
  searchV2FieldsValid,
} from "@/application/use-cases/fiches/retrieval/model-retrieval";
import type { TemplateField } from "@/domain/entities/chat-template";
import {
  parseChatbotInformationSources,
  resolveFieldUsage,
} from "@/domain/entities/chatbot-information";
import type { Fiche } from "@/domain/entities/fiche";
import { mergeSearchCandidates } from "@/domain/search-v2/candidate-merger";
import type { SearchCandidate, SearchStrategyHit } from "@/domain/search-v2/search-candidate";
import {
  buildSearchCatalog,
  observeSearchCatalog,
  type SearchCatalog,
  type SearchScope,
} from "@/domain/search-v2/search-catalog";
import type { ValidatedSearchPlan } from "@/domain/search-v2/search-plan";
import { searchFilterKey } from "@/domain/search-v2/search-plan-validator";
import type { ValidatedSearchV3Intent } from "@/domain/search-v3/search-intent";
import type { ValidatedSearchV4Intent } from "@/domain/search-v4/search-intent";
import {
  compileSearchHydration,
  compileSearchPlan,
  compileSearchSamples,
  compileSearchV3Hydration,
  compileSearchV3Intent,
  compileSearchV4Hydration,
  compileSearchV4Intent,
} from "./compile-search-plan";
import {
  SEARCH_READ_LIMITS,
  SearchReadBudget,
  SearchReadError,
  type SearchReadTransaction,
  safeReadError,
  withSearchReadTransaction,
} from "./read-budget";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Compare semantic JSON independently of JSONB object-key order. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    const object = record(item);
    return object === null
      ? item
      : Object.fromEntries(
          Object.keys(object)
            .sort()
            .map((key) => [key, object[key]]),
        );
  });
}

type AuthorizationRow = {
  model_key: string;
  model_version: number;
  label: string;
  description: string;
  intent: string;
  fields: unknown;
  retrieval: unknown;
  information_sources: unknown;
};
type Authorization = {
  scope: SearchScope;
  catalog: SearchCatalog;
  allowedFields: readonly string[];
  fingerprint: string;
  observation: SearchObservation;
  maxResults: number;
};

/** Every operation uses fresh persisted authorization, in the same read-only
 * snapshot as its data SELECT. No cached repositories or caller-supplied catalog.
 * Public turn only: the chat entrypoint must already have authenticated the
 * conversation capability and applied consent/OTP/quota guards. B2 is not an API.
 */
async function authorize(
  tx: SearchReadTransaction,
  identity: SearchTurnIdentity,
): Promise<Authorization> {
  const { rows } = await tx.query<AuthorizationRow>(
    `SELECT m.key AS model_key, m.version AS model_version,
      m.label, m.description, m.intent, m.fields, m.retrieval, c.information_sources
    FROM organizations o
    JOIN chat_links l ON l.organization_id = o.id AND l.id = $2
    JOIN chat_link_channels ch ON ch.link_id = l.id AND ch.channel = $5
    JOIN chatbot_configs c ON c.organization_id = o.id AND c.chat_link_id = l.id
      AND c.id = l.current_config_id AND c.id = $4
    JOIN conversations cv ON cv.organization_id = o.id AND cv.link_id = l.id
      AND cv.id = $3 AND cv.channel = ch.channel
    JOIN fiche_collectes m ON m.organization_id = o.id AND m.id = $6
    WHERE o.id = $1 AND o.suspended_at IS NULL AND l.actif = true
      AND (l.expires_at IS NULL OR l.expires_at > clock_timestamp())
      AND ch.enabled = true AND ch.identification_mode <> 'internal'
      AND (ch.identification_mode <> 'otp' OR cv.visitor_email_verified_at IS NOT NULL)
      AND cv.access_mode = 'public' AND cv.archivee = false AND cv.intervention_mode = 'ai'
      AND (ch.confidentialite_id IS NULL OR
        (cv.consentement_at IS NOT NULL AND cv.confidentialite_id = ch.confidentialite_id))
      AND octet_length(m.fields::text) <= 262144
      AND octet_length(c.information_sources::text) <= 524288
      AND (m.retrieval IS NULL OR octet_length(m.retrieval::text) <= 262144)`,
    [
      identity.organizationId,
      identity.linkId,
      identity.conversationId,
      identity.configId,
      identity.channelId,
      identity.modelId,
    ],
  );
  const row = rows[0];
  if (rows.length !== 1 || !row) throw new SearchReadError("UNAUTHORIZED");
  if (
    identity.expectedModelVersion !== undefined &&
    row.model_version !== identity.expectedModelVersion
  )
    throw new SearchReadError("STALE_SCOPE");
  const parsed = parseChatbotInformationSources(row.information_sources);
  if (!parsed.ok) throw new SearchReadError("UNAUTHORIZED");
  const models = parsed.value.dataSources?.models;
  const source = models && Object.hasOwn(models, row.model_key) ? models[row.model_key] : undefined;
  if (!source?.enabled) throw new SearchReadError("UNAUTHORIZED");
  if (
    identity.expectedSource !== undefined &&
    canonicalJson(source) !== canonicalJson(identity.expectedSource)
  ) {
    throw new SearchReadError("STALE_SCOPE");
  }
  if (source.mode === "selected" && (!source.ficheIds.length || !source.ficheIds.every(validId))) {
    throw new SearchReadError("NO_SEARCH_FIELDS");
  }
  if (
    !Array.isArray(row.fields) ||
    row.fields.some((field: unknown) => {
      const value = record(field);
      return (
        !value ||
        typeof value.name !== "string" ||
        typeof value.label !== "string" ||
        typeof value.type !== "string"
      );
    })
  )
    throw new SearchReadError("UNAUTHORIZED");
  const fields = row.fields as TemplateField[];
  const raw = record(row.retrieval);
  if (raw?.mode !== "search_v2" && raw?.mode !== "search_v3" && raw?.mode !== "search_v4") {
    throw new SearchReadError("UNAUTHORIZED");
  }
  const retrieval = parseRetrieval(raw);
  if (!retrieval || !searchV2FieldsValid(retrieval, fields))
    throw new SearchReadError("NO_SEARCH_FIELDS");
  const catalog = buildSearchCatalog(fields, retrieval.indexFields, source);
  if (!catalog.length) throw new SearchReadError("NO_SEARCH_FIELDS");
  const selection: SearchScope["selection"] =
    source.mode === "all"
      ? Object.freeze({ mode: "all" })
      : Object.freeze({ mode: "selected", ids: Object.freeze([...source.ficheIds]) });
  const scope: SearchScope = Object.freeze({
    organizationId: identity.organizationId,
    linkId: identity.linkId,
    channelId: identity.channelId,
    modelId: identity.modelId,
    modelVersion: row.model_version,
    selection,
  });
  return {
    scope,
    catalog,
    allowedFields: fields
      .filter((f) => resolveFieldUsage(source, f.name) !== "excluded")
      .map((f) => f.name),
    // JSONB keys have a stable order in pg. Include raw config source/model shape,
    // not just the version (retrieval can change without a schema revision).
    fingerprint: JSON.stringify([
      row.model_key,
      row.model_version,
      row.label,
      row.description,
      row.intent,
      row.fields,
      row.retrieval,
      source,
    ]),
    observation: {
      modelLabel: row.label,
      description: row.description,
      intent: row.intent,
      fields: observeSearchCatalog(catalog),
      samples: [],
      maxCandidates: retrieval.maxCandidates ?? 40,
    },
    maxResults: retrieval.maxResults ?? 5,
  };
}

async function reauthorize(
  tx: SearchReadTransaction,
  identity: SearchTurnIdentity,
  expected: Authorization,
): Promise<void> {
  const now = await authorize(tx, identity);
  if (now.fingerprint !== expected.fingerprint) throw new SearchReadError("STALE_SCOPE");
}

async function sample(
  tx: SearchReadTransaction,
  auth: Authorization,
): Promise<readonly SearchSample[]> {
  const names = auth.catalog
    .filter((field) => field.type !== "multi")
    .slice(0, 4)
    .map((field) => field.name);
  if (names.length === 0) return [];
  const compiled = compileSearchSamples(auth.scope, auth.catalog, names);
  if (!compiled) return [];
  const { rows } = await tx.query<{ field: string; value: string }>(compiled.text, compiled.values);
  const samples = new Map<string, Set<string>>();
  for (const row of rows) {
    const field = auth.catalog.find((f) => f.name === row.field && names.includes(f.name));
    if (!field || typeof row.value !== "string" || [...row.value].length > 150) continue;
    const values = samples.get(field.alias) ?? new Set<string>();
    if (values.size < 3) values.add(row.value);
    samples.set(field.alias, values);
  }
  return [...samples].map(([field, values]) => ({ field, values: [...values] }));
}

async function loadClasses(
  tx: SearchReadTransaction,
  organizationId: string,
): Promise<
  readonly { id: string; label: string; aliases: readonly string[]; description: string }[]
> {
  const { rows } = await tx.query<{
    id: string;
    label: string;
    aliases: unknown;
    description: string;
  }>(
    `SELECT id, label, aliases, description
       FROM classification_classes
      WHERE organization_id = $1 AND status = 'active'
      ORDER BY canonical_key ASC`,
    [organizationId],
  );
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    aliases: Array.isArray(row.aliases)
      ? row.aliases.filter((entry): entry is string => typeof entry === "string")
      : [],
    description: row.description,
  }));
}

type CandidateRow = { record_id: string; score: number };
type HydratedRow = {
  id: string;
  organization_id: string;
  fiche_collecte_id: string;
  legacy_id: string | null;
  legacy_kind: string | null;
  created_at: Date;
  conversation_id: string | null;
  app_user_id: string | null;
  created_by: string | null;
  oversized: boolean;
  data: unknown;
};
const failure = (error: unknown) => ({ ok: false as const, code: safeReadError(error) });

/** Create once per authorized turn. One observation, two candidate batches,
 * one hydration. No client is held across phases or IA calls. */
export function pgSearchV2Reader(pool: Pool, signal?: AbortSignal): SearchV2Reader {
  const budget = new SearchReadBudget(signal);
  let state:
    | { identity: SearchTurnIdentity; auth: Authorization; context: SearchReadContext }
    | undefined;
  let observed = false;
  let rechecked = false;
  let calls = 0;
  let lockedFilters: string | undefined;
  const completedStrategies = new Set<string>();
  let hydrated = false;
  let terminal = false;
  const issued = new WeakMap<SearchCandidateBatch, ValidatedSearchPlan>();
  const issuedV3 = new WeakMap<SearchCandidateBatch, ValidatedSearchV3Intent>();
  const issuedV4 = new WeakMap<SearchCandidateBatch, ValidatedSearchV4Intent>();
  const read = <T>(
    identity: SearchTurnIdentity,
    deadline: number,
    fn: (tx: SearchReadTransaction) => Promise<T>,
  ) => withSearchReadTransaction(pool, identity.organizationId, deadline, signal, fn);
  const getState = (context: SearchReadContext) => {
    if (terminal || !state || state.context !== context || hydrated)
      throw new SearchReadError("STALE_SCOPE");
    return state;
  };
  return {
    async observe(identity) {
      if (observed) return { ok: false, code: "STALE_SCOPE" };
      observed = true;
      if (
        ![
          identity.organizationId,
          identity.linkId,
          identity.conversationId,
          identity.configId,
          identity.modelId,
        ].every(validId) ||
        (identity.channelId !== "page" && identity.channelId !== "widget")
      )
        return { ok: false, code: "UNAUTHORIZED" };
      const trusted = Object.freeze({ ...identity });
      try {
        const { auth, samples, classes } = await budget.phase(0, (deadline) =>
          read(trusted, deadline, async (tx) => {
            const auth = await authorize(tx, trusted);
            return {
              auth,
              samples: await sample(tx, auth),
              classes: await loadClasses(tx, trusted.organizationId),
            };
          }),
        );
        const context: SearchReadContext = Object.freeze({
          catalog: auth.catalog,
          observation: Object.freeze({ ...auth.observation, samples }),
          maxCandidates: auth.observation.maxCandidates,
          maxResults: auth.maxResults,
          classes: Object.freeze(
            classes.map((entry) =>
              Object.freeze({ ...entry, aliases: Object.freeze([...entry.aliases]) }),
            ),
          ),
        });
        state = { identity: trusted, auth, context };
        return { ok: true, value: context };
      } catch (error) {
        terminal = true;
        return failure(error);
      }
    },
    async recheck(context): Promise<SearchReadResult<void>> {
      try {
        const { identity, auth } = getState(context);
        if (rechecked) throw new SearchReadError("INVALID_BUDGET");
        rechecked = true;
        await budget.phase(0, (deadline) =>
          read(identity, deadline, (tx) => reauthorize(tx, identity, auth)),
        );
        return { ok: true, value: undefined };
      } catch (error) {
        terminal = true;
        return failure(error);
      }
    },
    async search(context, plan, mode = "combined"): Promise<SearchExecutionResult> {
      try {
        const { identity, auth } = getState(context);
        if (calls >= 2) throw new SearchReadError("INVALID_BUDGET");
        calls++;
        const compiled = compileSearchPlan({
          plan,
          catalog: auth.catalog,
          scope: auth.scope,
          maxCandidates: context.maxCandidates,
          mode,
        });
        if (!compiled.ok) {
          // The compiler only emits indexed strategy errors after checking plan
          // provenance and all global patterns. Keep these already-valid filters.
          if (
            compiled.errors.length &&
            compiled.errors.every((error) => error.section === "strategies")
          ) {
            const key = searchFilterKey(plan.filters);
            if (lockedFilters !== undefined && lockedFilters !== key)
              throw new SearchReadError("INVALID_CANDIDATES");
            lockedFilters = key;
          }
          return { ok: false, code: "INVALID_PLAN", errors: compiled.errors };
        }
        const filterKey = searchFilterKey(plan.filters);
        if (lockedFilters !== undefined && lockedFilters !== filterKey) {
          throw new SearchReadError("INVALID_CANDIDATES");
        }
        lockedFilters = filterKey;
        if (
          plan.strategies.some((strategy) => completedStrategies.has(strategy.id)) ||
          completedStrategies.size + plan.strategies.length > 4
        ) {
          throw new SearchReadError("INVALID_BUDGET");
        }
        const candidates = await budget.phase(compiled.queries.length, async (deadline) => {
          const combined: SearchCandidate[] = [];
          const hits: SearchStrategyHit[] = [];
          const maxScore = plan.strategies.reduce((sum, strategy) => sum + strategy.priority, 0);
          // Wait for both tasks to settle, even on failure. No detached work or
          // partial results after authorization/DB failure. Parallelism <= 2.
          for (let i = 0; i < compiled.queries.length; i += 2) {
            const settled = await Promise.allSettled(
              compiled.queries.slice(i, i + 2).map((query) =>
                read(identity, deadline, async (tx) => {
                  await reauthorize(tx, identity, auth);
                  const { rows } = await tx.query<CandidateRow>(query.text, query.values);
                  if (
                    rows.length > context.maxCandidates ||
                    new Set(rows.map((row) => row.record_id)).size !== rows.length ||
                    rows.some(
                      (row) =>
                        !validId(row.record_id) ||
                        !Number.isInteger(row.score) ||
                        row.score < 1 ||
                        row.score > maxScore,
                    )
                  ) {
                    throw new SearchReadError("INVALID_CANDIDATES");
                  }
                  return { query, rows };
                }),
              ),
            );
            for (const result of settled) {
              if (result.status === "rejected") throw result.reason;
              for (const row of result.value.rows) {
                const strategyId = result.value.query.strategyId;
                if (strategyId === undefined)
                  combined.push({ recordId: row.record_id, score: row.score });
                else hits.push({ recordId: row.record_id, strategyId });
              }
            }
          }
          return mode === "combined"
            ? combined
            : mergeSearchCandidates(plan, hits, context.maxCandidates);
        });
        const batch = Object.freeze({
          candidates: Object.freeze(candidates.map((candidate) => Object.freeze(candidate))),
        });
        issued.set(batch, plan);
        for (const strategy of plan.strategies) completedStrategies.add(strategy.id);
        return { ok: true, value: batch };
      } catch (error) {
        terminal = true;
        return failure(error);
      }
    },
    async searchV4(context, intent) {
      try {
        const { identity, auth } = getState(context);
        if (calls >= 2) throw new SearchReadError("INVALID_BUDGET");
        calls++;
        const compiled = compileSearchV4Intent({
          intent,
          catalog: auth.catalog,
          scope: auth.scope,
          maxCandidates: context.maxCandidates,
        });
        if (!compiled.ok) return { ok: false, code: "INVALID_PLAN", errors: compiled.errors };
        const query = compiled.queries[0];
        if (!query) throw new SearchReadError("INVALID_CANDIDATES");
        const candidates = await budget.phase(1, (deadline) =>
          read(identity, deadline, async (tx) => {
            await reauthorize(tx, identity, auth);
            const { rows } = await tx.query<CandidateRow>(query.text, query.values);
            const maxScore = Math.max(1, intent.keywords.length * 10) + 1;
            if (
              rows.length > context.maxCandidates ||
              new Set(rows.map((row) => row.record_id)).size !== rows.length ||
              rows.some(
                (row) =>
                  !validId(row.record_id) ||
                  !Number.isInteger(row.score) ||
                  row.score < 1 ||
                  row.score > maxScore,
              )
            ) {
              throw new SearchReadError("INVALID_CANDIDATES");
            }
            return rows.map((row) => ({ recordId: row.record_id, score: row.score }));
          }),
        );
        const batch = Object.freeze({
          candidates: Object.freeze(candidates.map((candidate) => Object.freeze(candidate))),
        });
        issuedV4.set(batch, intent);
        return { ok: true, value: batch };
      } catch (error) {
        terminal = true;
        return failure(error);
      }
    },
    pauseBudget() {
      budget.pause();
    },
    resumeBudget() {
      budget.resume();
    },
    async searchV3(context, intent) {
      try {
        const { identity, auth } = getState(context);
        if (calls >= 2) throw new SearchReadError("INVALID_BUDGET");
        calls++;
        const compiled = compileSearchV3Intent({
          intent,
          catalog: auth.catalog,
          scope: auth.scope,
          maxCandidates: context.maxCandidates,
        });
        if (!compiled.ok) return { ok: false, code: "INVALID_PLAN", errors: compiled.errors };
        const query = compiled.queries[0];
        if (!query) throw new SearchReadError("INVALID_CANDIDATES");
        const candidates = await budget.phase(1, (deadline) =>
          read(identity, deadline, async (tx) => {
            await reauthorize(tx, identity, auth);
            const { rows } = await tx.query<CandidateRow>(query.text, query.values);
            if (
              rows.length > context.maxCandidates ||
              new Set(rows.map((row) => row.record_id)).size !== rows.length ||
              rows.some(
                (row) =>
                  !validId(row.record_id) ||
                  !Number.isInteger(row.score) ||
                  row.score < 1 ||
                  row.score > Math.max(1, intent.keywords.length * 10),
              )
            ) {
              throw new SearchReadError("INVALID_CANDIDATES");
            }
            return rows.map((row) => ({ recordId: row.record_id, score: row.score }));
          }),
        );
        const batch = Object.freeze({
          candidates: Object.freeze(candidates.map((candidate) => Object.freeze(candidate))),
        });
        issuedV3.set(batch, intent);
        return { ok: true, value: batch };
      } catch (error) {
        terminal = true;
        return failure(error);
      }
    },
    async hydrate(
      context,
      batches,
      ids,
      projectionFields,
    ): Promise<SearchReadResult<readonly Fiche[]>> {
      try {
        const { identity, auth } = getState(context);
        hydrated = true;
        ids = [...ids];
        if (
          batches.length < 1 ||
          batches.length > 2 ||
          new Set(batches).size !== batches.length ||
          ids.length > Math.min(context.maxCandidates, context.maxResults) ||
          new Set(ids).size !== ids.length ||
          !ids.every(validId)
        ) {
          throw new SearchReadError("INVALID_CANDIDATES");
        }
        const plans = batches.map((batch) => issued.get(batch));
        const plan = plans[0];
        const onlyBatch = batches[0];
        if (plan === undefined && batches.length === 1 && onlyBatch !== undefined) {
          const intentV4 = issuedV4.get(onlyBatch);
          if (intentV4 !== undefined) {
            const allowedIdsV4 = new Set(onlyBatch.candidates.map((c) => c.recordId));
            if (!ids.every((id) => allowedIdsV4.has(id)))
              throw new SearchReadError("INVALID_CANDIDATES");
            if (!ids.length) return { ok: true, value: [] };
            const queryV4 = compileSearchV4Hydration({
              intent: intentV4,
              catalog: auth.catalog,
              scope: auth.scope,
              ids,
              fields: projectionFields ?? auth.allowedFields,
              maxBytes: SEARCH_READ_LIMITS.hydratedBytes,
            });
            if (!queryV4) throw new SearchReadError("INVALID_CANDIDATES");
            const valueV4 = await budget.phase(0, (deadline) =>
              read(identity, deadline, async (tx) => {
                await reauthorize(tx, identity, auth);
                const { rows } = await tx.query<HydratedRow>(queryV4.text, queryV4.values);
                if (rows.some((row) => row.oversized))
                  throw new SearchReadError("HYDRATION_TOO_LARGE");
                const byId = new Map<string, Fiche>();
                const allowed = projectionFields ?? auth.allowedFields;
                for (const row of rows) {
                  const data = record(row.data);
                  if (
                    !data ||
                    row.organization_id !== identity.organizationId ||
                    row.fiche_collecte_id !== identity.modelId ||
                    !ids.includes(row.id) ||
                    byId.has(row.id) ||
                    Object.keys(data).some((key) => !allowed.includes(key))
                  ) {
                    throw new SearchReadError("INVALID_CANDIDATES");
                  }
                  byId.set(row.id, {
                    id: row.id,
                    organizationId: row.organization_id,
                    ficheCollecteId: row.fiche_collecte_id,
                    legacyId: row.legacy_id,
                    legacyKind: row.legacy_kind,
                    createdAt: row.created_at.toISOString(),
                    conversationId: row.conversation_id,
                    appUserId: row.app_user_id,
                    createdBy: row.created_by,
                    archivee: false,
                    data,
                  } as Fiche);
                }
                return ids.flatMap((id) => byId.get(id) ?? []);
              }),
            );
            return { ok: true, value: valueV4 };
          }
          const intent = issuedV3.get(onlyBatch);
          if (intent === undefined) throw new SearchReadError("INVALID_CANDIDATES");
          const allowedIdsV3 = new Set(onlyBatch.candidates.map((c) => c.recordId));
          if (!ids.every((id) => allowedIdsV3.has(id)))
            throw new SearchReadError("INVALID_CANDIDATES");
          if (!ids.length) return { ok: true, value: [] };
          const queryV3 = compileSearchV3Hydration({
            intent,
            catalog: auth.catalog,
            scope: auth.scope,
            ids,
            fields: projectionFields ?? auth.allowedFields,
            maxBytes: SEARCH_READ_LIMITS.hydratedBytes,
          });
          if (!queryV3) throw new SearchReadError("INVALID_CANDIDATES");
          const valueV3 = await budget.phase(0, (deadline) =>
            read(identity, deadline, async (tx) => {
              await reauthorize(tx, identity, auth);
              const { rows } = await tx.query<HydratedRow>(queryV3.text, queryV3.values);
              if (rows.some((row) => row.oversized))
                throw new SearchReadError("HYDRATION_TOO_LARGE");
              const byId = new Map<string, Fiche>();
              for (const row of rows) {
                const data = record(row.data);
                if (
                  !data ||
                  row.organization_id !== identity.organizationId ||
                  row.fiche_collecte_id !== identity.modelId ||
                  !ids.includes(row.id) ||
                  byId.has(row.id) ||
                  Object.keys(data).some(
                    (key) => !(projectionFields ?? auth.allowedFields).includes(key),
                  )
                ) {
                  throw new SearchReadError("INVALID_CANDIDATES");
                }
                byId.set(row.id, {
                  id: row.id,
                  organizationId: row.organization_id,
                  ficheCollecteId: row.fiche_collecte_id,
                  legacyId: row.legacy_id,
                  legacyKind: row.legacy_kind,
                  createdAt: row.created_at.toISOString(),
                  conversationId: row.conversation_id,
                  appUserId: row.app_user_id,
                  createdBy: row.created_by,
                  archivee: false,
                  data,
                });
              }
              return ids.flatMap((id) => byId.get(id) ?? []);
            }),
          );
          return { ok: true, value: valueV3 };
        }
        if (
          !plan ||
          plans.some(
            (other) => !other || searchFilterKey(other.filters) !== searchFilterKey(plan.filters),
          )
        ) {
          throw new SearchReadError("INVALID_CANDIDATES");
        }
        const allowedIds = new Set(
          batches.flatMap((batch) => batch.candidates.map((c) => c.recordId)),
        );
        if (!ids.every((id) => allowedIds.has(id))) throw new SearchReadError("INVALID_CANDIDATES");
        if (!ids.length) return { ok: true, value: [] };
        const query = compileSearchHydration({
          plan,
          catalog: auth.catalog,
          scope: auth.scope,
          ids,
          fields: auth.allowedFields,
          maxBytes: SEARCH_READ_LIMITS.hydratedBytes,
        });
        if (!query) throw new SearchReadError("INVALID_CANDIDATES");
        const value = await budget.phase(0, (deadline) =>
          read(identity, deadline, async (tx) => {
            await reauthorize(tx, identity, auth);
            const { rows } = await tx.query<HydratedRow>(query.text, query.values);
            if (rows.some((row) => row.oversized)) throw new SearchReadError("HYDRATION_TOO_LARGE");
            const byId = new Map<string, Fiche>();
            for (const row of rows) {
              const data = record(row.data);
              if (
                !data ||
                row.organization_id !== identity.organizationId ||
                row.fiche_collecte_id !== identity.modelId ||
                !ids.includes(row.id) ||
                byId.has(row.id) ||
                Object.keys(data).some((key) => !auth.allowedFields.includes(key))
              ) {
                throw new SearchReadError("INVALID_CANDIDATES");
              }
              byId.set(row.id, {
                id: row.id,
                organizationId: row.organization_id,
                ficheCollecteId: row.fiche_collecte_id,
                legacyId: row.legacy_id,
                legacyKind: row.legacy_kind,
                createdAt: row.created_at.toISOString(),
                conversationId: row.conversation_id,
                appUserId: row.app_user_id,
                createdBy: row.created_by,
                archivee: false,
                data,
              });
            }
            return ids.flatMap((id) => byId.get(id) ?? []);
          }),
        );
        return { ok: true, value };
      } catch (error) {
        terminal = true;
        return failure(error);
      }
    },
  };
}
