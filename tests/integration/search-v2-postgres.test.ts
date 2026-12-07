import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  SearchReadContext,
  SearchReadResult,
  SearchTurnIdentity,
  SearchV2Reader,
} from "@/application/ports/search-v2-reader";
import { createSearchV2Turn } from "@/application/use-cases/chat/search-v2-turn";
import { executeUnifiedDataSources } from "@/application/use-cases/chat/unified-data-sources";
import type { ChatLink, Conversation } from "@/domain/entities/chat";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import {
  type ChatbotDataSource,
  parseChatbotInformationSources,
} from "@/domain/entities/chatbot-information";
import { validateSearchPlan } from "@/domain/search-v2/search-plan-validator";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import {
  safeReadError,
  withSearchReadTransaction,
} from "@/infrastructure/db/search-v2/read-budget";
import { pgSearchV2Reader } from "@/infrastructure/db/search-v2/reader";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
let a: SearchTurnIdentity;
let b: SearchTurnIdentity;
let other: SearchTurnIdentity;
const ids: Record<string, string> = {};
const definition: TemplateDefinition = {
  key: "search-reader-test",
  label: "Catalogue",
  description: "Démonstration",
  systemPrompt: "",
  renderTemplate: "",
  fields: [
    { name: "nom", label: "Nom", type: "text", required: false },
    { name: "prix", label: "Prix", type: "number", required: false },
    { name: "secret", label: "Interne", type: "text", required: false },
  ],
};
const source: ChatbotDataSource = {
  enabled: true,
  mode: "all",
  ficheIds: [],
  fieldUsage: { nom: "context", prix: "context", secret: "excluded" },
};
const info = (s: ChatbotDataSource) =>
  JSON.stringify({ dataSources: { models: { [definition.key]: s } } });
const retrieval = JSON.stringify({
  mode: "search_v2",
  indexFields: definition.fields.map(({ name }) => ({ name })),
  maxCandidates: 40,
  maxResults: 5,
});
function value<T>(result: SearchReadResult<T>): T {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}
function id(name: string): string {
  const result = ids[name];
  if (!result) throw new Error(`Missing fixture ${name}`);
  return result;
}
async function insertId(sql: string, parameters: unknown[]) {
  const result = await pool.query<{ id: string }>(sql, parameters);
  const row = result.rows[0];
  if (!row) throw new Error("Missing inserted ID");
  return row.id;
}
async function makeTurn(
  organizationId: string,
  modelId: string,
  name: string,
): Promise<SearchTurnIdentity> {
  const linkId = await insertId(
    "INSERT INTO chat_links (organization_id, token_hash, type) VALUES ($1,$2,'standard') RETURNING id",
    [organizationId, name],
  );
  await pool.query(
    "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode) VALUES ($1,'page',true,'anonymous'),($1,'widget',false,'anonymous')",
    [linkId],
  );
  const configId = await insertId(
    "INSERT INTO chatbot_configs(organization_id,chat_link_id,version,information_sources) VALUES ($1,$2,1,$3::jsonb) RETURNING id",
    [organizationId, linkId, info(source)],
  );
  await pool.query("UPDATE chat_links SET current_config_id=$1 WHERE id=$2", [configId, linkId]);
  const conversationId = await insertId(
    "INSERT INTO conversations(organization_id,link_id,channel,config_id) VALUES ($1,$2,'page',$3) RETURNING id",
    [organizationId, linkId, configId],
  );
  return { organizationId, modelId, linkId, configId, conversationId, channelId: "page" };
}
async function makeTenant(name: string) {
  const org = await makeOrganization(pool, name);
  const model = await insertId(
    "INSERT INTO fiche_collectes(organization_id,key,label,fields,retrieval) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb) RETURNING id",
    [org, definition.key, definition.label, JSON.stringify(definition.fields), retrieval],
  );
  return makeTurn(org, model, name);
}
async function fiche(
  name: string,
  owner: SearchTurnIdentity,
  nom: string,
  options: {
    mode?: "global" | "inherit" | "restricted" | "none";
    links?: string[];
    prix?: unknown;
    secret?: string;
  } = {},
) {
  const f = await pgFicheRepository(pool).create(owner.organizationId, {
    conversationId: null,
    prospectId: null,
    createdBy: null,
    definition,
    ficheCollecteId: owner.modelId,
    data: { nom, prix: options.prix ?? 100, secret: options.secret ?? "interne" },
    scopeMode: options.mode ?? "global",
    chatLinkIds: options.links ?? [],
  });
  ids[name] = f.id;
}
async function configure(owner: SearchTurnIdentity, policy: ChatbotDataSource) {
  await pool.query("UPDATE chatbot_configs SET information_sources=$1::jsonb WHERE id=$2", [
    info(policy),
    owner.configId,
  ]);
}
const match = (field = "f1", term = "basket") => ({
  field,
  op: "match",
  mode: "whole_word",
  terms: [term],
});
const filter = { field: "f2", op: "lt", value: 200 };
function plan(context: SearchReadContext, filters: unknown[] = [filter], condition = match()) {
  const parsed = validateSearchPlan(
    JSON.stringify({
      version: 1,
      filters,
      strategies: [{ id: "q1", priority: 3, all: [condition] }],
    }),
    context.catalog,
  );
  if (!parsed.ok || parsed.errors.length) throw new Error("Invalid plan fixture");
  return parsed.plan;
}
async function observe(owner = a) {
  const reader = pgSearchV2Reader(pool);
  const context = value(await reader.observe(owner));
  return { reader, context };
}
async function search(
  reader: SearchV2Reader,
  context: SearchReadContext,
  mode: "combined" | "separate" = "combined",
) {
  const result = await reader.search(context, plan(context), mode);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}
const sorted = (list: readonly string[]) => [...list].sort();
const visible = () => sorted([id("a-global"), id("a-inherit"), id("a-restricted")]);

beforeAll(async () => {
  pool = await setupDb();
  a = await makeTenant("reader-a");
  b = await makeTenant("reader-b");
  other = await makeTurn(a.organizationId, a.modelId, "reader-a-other");
  await fiche("a-global", a, "basket global");
  await fiche("a-inherit", a, "basket héritée", { mode: "inherit" });
  await fiche("a-restricted", a, "basket restreinte", { mode: "restricted", links: [a.linkId] });
  await fiche("a-other", a, "basket autre lien", { mode: "restricted", links: [other.linkId] });
  await fiche("a-none", a, "basket interdite", { mode: "none" });
  await fiche("a-archived", a, "basket archivée");
  await pgFicheRepository(pool).setArchivee(a.organizationId, id("a-archived"), true);
  await fiche("a-secret", a, "sandale", { secret: "basket" });
  await fiche("a-old", a, "basket historique", { prix: "100" });
  await fiche("a-costly", a, "basket chère", { prix: 1000 });
  await fiche("b-global", b, "basket tenant B");
  const legacy = "11111111-1111-4111-8111-111111111111";
  ids.legacy = legacy;
  await pool.query(
    "UPDATE fiches SET legacy_id=$1, legacy_kind='connaissance' WHERE id=ANY($2::uuid[])",
    [legacy, [id("a-global"), id("b-global")]],
  );
});
afterAll(async () => {
  if (pool) await pool.end();
});

describe("Search V2 B2 : lecteur PostgreSQL multitenant", () => {
  it("respecte les droits A/B, le lien, les champs exclus, l'archivage et les types JSON", async () => {
    const { reader, context } = await observe();
    expect(context.observation.fields.map((f) => f.label)).toEqual(["Nom", "Prix"]);
    expect(context.observation.samples).toEqual([]);
    const batch = await search(reader, context);
    expect(sorted(batch.candidates.map((c) => c.recordId))).toEqual(visible());
    const hydrated = value(
      await reader.hydrate(
        context,
        [batch],
        batch.candidates.map((c) => c.recordId),
      ),
    );
    expect(hydrated.map((f) => f.id)).toEqual(batch.candidates.map((c) => c.recordId));
    expect(
      hydrated.every(
        (f) => !Object.hasOwn(f.data, "secret") && f.organizationId === a.organizationId,
      ),
    ).toBe(true);
    const tenantB = await observe(b);
    expect(
      (await search(tenantB.reader, tenantB.context)).candidates.map((c) => c.recordId),
    ).toEqual([id("b-global")]);
    const secondLink = await observe(other);
    expect(
      sorted(
        (await search(secondLink.reader, secondLink.context)).candidates.map((c) => c.recordId),
      ),
    ).toEqual(sorted([id("a-global"), id("a-inherit"), id("a-other")]));
  });
  it("refuse une identité étrangère, une conversation d'un autre lien et un canal non actif", async () => {
    for (const identity of [
      { ...a, modelId: b.modelId },
      { ...a, linkId: b.linkId },
      { ...a, conversationId: other.conversationId },
      { ...a, configId: other.configId },
      { ...a, channelId: "widget" as const },
    ]) {
      expect(await pgSearchV2Reader(pool).observe(identity)).toEqual({
        ok: false,
        code: "UNAUTHORIZED",
      });
    }
  });
  it("refuse une organisation suspendue, un lien expiré et un canal interne", async () => {
    await pool.query("UPDATE organizations SET suspended_at=now() WHERE id=$1", [a.organizationId]);
    try {
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({ ok: false, code: "UNAUTHORIZED" });
    } finally {
      await pool.query("UPDATE organizations SET suspended_at=NULL WHERE id=$1", [
        a.organizationId,
      ]);
    }
    await pool.query("UPDATE chat_links SET expires_at=now()-interval '1 day' WHERE id=$1", [
      a.linkId,
    ]);
    try {
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({ ok: false, code: "UNAUTHORIZED" });
    } finally {
      await pool.query("UPDATE chat_links SET expires_at=NULL WHERE id=$1", [a.linkId]);
    }
    await pool.query(
      "UPDATE chat_link_channels SET identification_mode='internal' WHERE link_id=$1 AND channel='page'",
      [a.linkId],
    );
    try {
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({ ok: false, code: "UNAUTHORIZED" });
    } finally {
      await pool.query(
        "UPDATE chat_link_channels SET identification_mode='anonymous' WHERE link_id=$1 AND channel='page'",
        [a.linkId],
      );
    }
  });
  it("garde selected vide fermé et résout un legacy ID uniquement dans le tenant", async () => {
    try {
      await configure(a, { ...source, mode: "selected", ficheIds: [] });
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({
        ok: false,
        code: "NO_SEARCH_FIELDS",
      });
      await configure(a, {
        ...source,
        mode: "selected",
        ficheIds: [id("legacy"), id("b-global"), id("a-other")],
      });
      const { reader, context } = await observe();
      const batch = await search(reader, context);
      expect(batch.candidates.map((c) => c.recordId)).toEqual([id("a-global")]);
      expect(await reader.hydrate(context, [batch], [id("legacy")])).toEqual({
        ok: false,
        code: "INVALID_CANDIDATES",
      });
    } finally {
      await configure(a, source);
    }
  });
  it("P0.1 : accepte une politique implicite sans élargir les droits", async () => {
    const { fieldUsage: _, ...implicit } = source;
    try {
      for (const candidate of [implicit, { ...implicit, publicFields: ["nom"] }]) {
        await configure(a, candidate);
        const context = value(await pgSearchV2Reader(pool).observe(a));
        expect(context.catalog.map((field) => field.name)).toEqual(["nom", "prix", "secret"]);
      }
      await configure(a, { ...source, fieldUsage: {} });
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({
        ok: false,
        code: "NO_SEARCH_FIELDS",
      });
      await configure(a, { ...source, fieldUsage: { nom: "excluded" } });
      expect((await pgSearchV2Reader(pool).observe(a)).ok).toBe(false);
    } finally {
      await configure(a, source);
    }
  });
  it("ne réinterprète pas les champs exclus ni les configurations vides", async () => {
    try {
      await configure(a, { ...source, fieldUsage: {} });
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({
        ok: false,
        code: "NO_SEARCH_FIELDS",
      });
      await configure(a, source);
      await pool.query("UPDATE fiche_collectes SET retrieval=$1::jsonb WHERE id=$2", [
        JSON.stringify({ mode: "search_v2", indexFields: [] }),
        a.modelId,
      ]);
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({
        ok: false,
        code: "NO_SEARCH_FIELDS",
      });
    } finally {
      await configure(a, source);
      await pool.query("UPDATE fiche_collectes SET retrieval=$1::jsonb WHERE id=$2", [
        retrieval,
        a.modelId,
      ]);
    }
  });
  it("échantillonne seulement sur opt-in du tenant et du champ, sans ID ni contenu exclu", async () => {
    try {
      await configure(a, {
        ...source,
        mode: "selected",
        ficheIds: [id("a-global"), id("a-other"), id("b-global")],
      });
      const approval = {
        organizationId: a.organizationId,
        modelId: a.modelId,
        providerApproved: true as const,
        fields: ["nom", "secret"],
      };
      const context = value(await pgSearchV2Reader(pool).observe(a, approval));
      expect(context.observation.samples).toEqual([{ field: "f1", values: ["basket global"] }]);
      const rejected = value(
        await pgSearchV2Reader(pool).observe(a, { ...approval, organizationId: b.organizationId }),
      );
      expect(rejected.observation.samples).toEqual([]);
      await pool.query(
        "UPDATE fiches SET data=jsonb_set(data,'{nom}',to_jsonb('client@example.com'::text)) WHERE id=$1",
        [id("a-global")],
      );
      expect(value(await pgSearchV2Reader(pool).observe(a, approval)).observation.samples).toEqual(
        [],
      );
    } finally {
      await pool.query(
        "UPDATE fiches SET data=jsonb_set(data,'{nom}',to_jsonb('basket global'::text)) WHERE id=$1",
        [id("a-global")],
      );
      await configure(a, source);
    }
  });
  it("refuse la correction IA après révocation du canal", async () => {
    const { reader, context } = await observe();
    await pool.query(
      "UPDATE chat_link_channels SET enabled=false WHERE link_id=$1 AND channel='page'",
      [a.linkId],
    );
    try {
      expect(await reader.recheck(context)).toEqual({ ok: false, code: "UNAUTHORIZED" });
    } finally {
      await pool.query(
        "UPDATE chat_link_channels SET enabled=true WHERE link_id=$1 AND channel='page'",
        [a.linkId],
      );
    }
  });
  it("revérifie les filtres et la portée au moment de l'hydratation", async () => {
    const { reader, context } = await observe();
    const batch = await search(reader, context);
    try {
      await pool.query("UPDATE fiches SET data=jsonb_set(data,'{prix}','500'::jsonb) WHERE id=$1", [
        id("a-global"),
      ]);
      await pool.query("UPDATE fiches SET scope_mode='none' WHERE id=$1", [id("a-restricted")]);
      const rows = value(
        await reader.hydrate(
          context,
          [batch],
          batch.candidates.map((c) => c.recordId),
        ),
      );
      expect(rows.map((f) => f.id)).toEqual([id("a-inherit")]);
    } finally {
      await pool.query("UPDATE fiches SET data=jsonb_set(data,'{prix}','100'::jsonb) WHERE id=$1", [
        id("a-global"),
      ]);
      await pool.query("UPDATE fiches SET scope_mode='restricted' WHERE id=$1", [
        id("a-restricted"),
      ]);
    }
  });
  it("abandonne un catalogue obsolète après changement de politique ou de révision", async () => {
    const first = await observe();
    try {
      await configure(a, { ...source, fieldUsage: { nom: "context" } });
      expect(await first.reader.search(first.context, plan(first.context))).toEqual({
        ok: false,
        code: "STALE_SCOPE",
      });
    } finally {
      await configure(a, source);
    }
    const second = await observe();
    const batch = await search(second.reader, second.context);
    try {
      await pool.query("UPDATE fiche_collectes SET version=version+1 WHERE id=$1", [a.modelId]);
      expect(await second.reader.hydrate(second.context, [batch], [id("a-global")])).toEqual({
        ok: false,
        code: "STALE_SCOPE",
      });
    } finally {
      await pool.query("UPDATE fiche_collectes SET version=version-1 WHERE id=$1", [a.modelId]);
    }
  });
  it("refuse une réparation qui retire les filtres et des lots/candidats forgés", async () => {
    const first = await observe();
    await search(first.reader, first.context);
    expect(await first.reader.search(first.context, plan(first.context, []))).toEqual({
      ok: false,
      code: "INVALID_CANDIDATES",
    });
    const second = await observe();
    const batch = await search(second.reader, second.context);
    expect(
      await second.reader.hydrate(
        second.context,
        [{ candidates: batch.candidates }],
        [id("a-global")],
      ),
    ).toEqual({ ok: false, code: "INVALID_CANDIDATES" });
    const third = await observe();
    const good = await search(third.reader, third.context);
    expect(await third.reader.hydrate(third.context, [good], [id("b-global")])).toEqual({
      ok: false,
      code: "INVALID_CANDIDATES",
    });
  });
  it("refuse une projection trop volumineuse, sans renvoyer sa valeur brute", async () => {
    const { reader, context } = await observe();
    const batch = await search(reader, context);
    try {
      await pool.query(
        "UPDATE fiches SET data=jsonb_set(data,'{nom}',to_jsonb(repeat('x',1100000))) WHERE id=$1",
        [id("a-global")],
      );
      expect(await reader.hydrate(context, [batch], [id("a-global")])).toEqual({
        ok: false,
        code: "HYDRATION_TOO_LARGE",
      });
    } finally {
      await pool.query(
        "UPDATE fiches SET data=jsonb_set(data,'{nom}',to_jsonb('basket global'::text)) WHERE id=$1",
        [id("a-global")],
      );
    }
  });
  it("exécute le mode séparé derrière le même périmètre", async () => {
    const { reader, context } = await observe();
    const raw = {
      version: 1,
      filters: [filter],
      strategies: [
        { id: "q1", priority: 3, all: [match()] },
        { id: "q2", priority: 1, all: [match("f1", "global")] },
      ],
    };
    const checked = validateSearchPlan(JSON.stringify(raw), context.catalog);
    if (!checked.ok || checked.errors.length) throw new Error("Invalid fixture");
    const result = await reader.search(context, checked.plan, "separate");
    if (!result.ok) throw new Error(result.code);
    expect(sorted(result.value.candidates.map((c) => c.recordId))).toEqual(visible());
    expect(result.value.candidates[0]).toEqual({ recordId: id("a-global"), score: 4 });
  });
  it("applique la portée héritée du modèle comme le repository historique", async () => {
    await pool.query(
      "UPDATE fiche_collectes SET scope_mode='restricted', chat_link_ids=ARRAY[$1::uuid] WHERE id=$2",
      [other.linkId, a.modelId],
    );
    try {
      const { reader, context } = await observe();
      const actual = sorted((await search(reader, context)).candidates.map((c) => c.recordId));
      const legacy = await pgFicheRepository(pool).listForModelRuntime?.(
        a.organizationId,
        a.linkId,
        definition.key,
        null,
      );
      expect(actual).toEqual(
        sorted(
          (legacy ?? [])
            .filter(
              (f) =>
                typeof f.data.nom === "string" &&
                f.data.nom.startsWith("basket") &&
                typeof f.data.prix === "number" &&
                f.data.prix < 200,
            )
            .map((f) => f.id),
        ),
      );
      expect(actual).toEqual(sorted([id("a-global"), id("a-restricted")]));
    } finally {
      await pool.query(
        "UPDATE fiche_collectes SET scope_mode='global', chat_link_ids='{}'::uuid[] WHERE id=$1",
        [a.modelId],
      );
    }
  });
  it("annule une lecture active sans recycler la connexion", async () => {
    const controller = new AbortController();
    let pid: number | undefined;
    let code = "OK";
    try {
      await withSearchReadTransaction(
        pool,
        a.organizationId,
        performance.now() + 2500,
        controller.signal,
        async (tx) => {
          const { rows } = await tx.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
          pid = rows[0]?.pid;
          const timer = setTimeout(() => controller.abort(), 50);
          try {
            await tx.query("SELECT pg_sleep(5)");
          } finally {
            clearTimeout(timer);
          }
        },
      );
    } catch (error) {
      code = safeReadError(error);
    }
    expect(code).toBe("ABORTED");
    expect(typeof pid).toBe("number");
    const { rows } = await pool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    expect(rows[0]?.pid === pid).toBe(false);
  });
  it("applique READ ONLY, statement_timeout et rollback réels", async () => {
    const settings = await withSearchReadTransaction(
      pool,
      a.organizationId,
      performance.now() + 2500,
      undefined,
      async (tx) => {
        const { rows } = await tx.query<{ read_only: string; tenant: string }>(
          "SELECT current_setting('transaction_read_only') AS read_only, current_setting('app.organization_id') AS tenant",
        );
        return rows[0];
      },
    );
    expect(settings).toEqual({ read_only: "on", tenant: a.organizationId });
    let code = "OK";
    try {
      await withSearchReadTransaction(
        pool,
        a.organizationId,
        performance.now() + 2500,
        undefined,
        (tx) => tx.query("SELECT pg_sleep(2)"),
      );
    } catch (error) {
      code = safeReadError(error);
    }
    expect(code).toBe("TIMEOUT");
    expect((await pool.query("SELECT 1 AS ok")).rows).toEqual([{ ok: 1 }]);
  });
  it("D1 : le runtime utilise le lecteur réel sans charger toutes les fiches", async () => {
    const parsed = parseChatbotInformationSources(JSON.parse(info(source)));
    if (!parsed.ok) throw new Error("Invalid fixture");
    const config = { id: a.configId, informationSources: parsed.value } as ChatbotConfig;
    const conversation = {
      id: a.conversationId,
      organizationId: a.organizationId,
      linkId: a.linkId,
      channel: a.channelId,
      accessMode: "public",
      interventionMode: "ai",
    } as Conversation;
    let aiCalls = 0;
    let globalReads = 0;
    const ai = {
      async complete() {
        aiCalls++;
        return JSON.stringify({
          version: 1,
          filters: [filter],
          strategies: [{ id: "q1", priority: 3, all: [match()] }],
        });
      },
    };
    const recordUsage = () => {};
    const searchV2Turn = createSearchV2Turn({
      conversation,
      configId: a.configId,
      question: "basket à moins de 200",
      ai,
      recordUsage,
      createReader: (signal: AbortSignal) => pgSearchV2Reader(pool, signal),
    });
    const result = await executeUnifiedDataSources({
      deps: {
        ficheCollectes: pgFicheCollecteRepository(pool),
        fiches: {
          async listForModelRuntime() {
            globalReads++;
            throw new Error("forbidden global read");
          },
        },
      },
      organizationId: a.organizationId,
      link: { id: a.linkId } as ChatLink,
      config,
      conversationId: a.conversationId,
      question: "basket",
      ai,
      recordUsage,
      searchV2Turn,
    });
    expect(globalReads).toBe(0);
    expect(aiCalls).toBe(1);
    expect(result.degraded).toBe(false);
    expect(
      sorted(result.retrieved.map((entry: { fiche: { id: string } }) => entry.fiche.id)),
    ).toEqual(visible());
    expect(result.context).not.toContain("tenant B");
    expect(result.context).not.toContain("interne");
  });
  it("D1 : vérifie la version et la politique de projection courantes", async () => {
    expect(await pgSearchV2Reader(pool).observe({ ...a, expectedModelVersion: 999 })).toEqual({
      ok: false,
      code: "STALE_SCOPE",
    });
    expect(
      await pgSearchV2Reader(pool).observe({
        ...a,
        expectedSource: { ...source, fieldUsage: { nom: "context_and_source" } },
      }),
    ).toEqual({ ok: false, code: "STALE_SCOPE" });
  });
  it("D1 : révoque le lecteur si le modèle quitte explicitement V2", async () => {
    const { reader, context } = await observe();
    try {
      await pool.query("UPDATE fiche_collectes SET retrieval=$1::jsonb WHERE id=$2", [
        JSON.stringify({ mode: "search", indexFields: [{ name: "nom" }] }),
        a.modelId,
      ]);
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({ ok: false, code: "UNAUTHORIZED" });
      expect(await reader.search(context, plan(context))).toEqual({
        ok: false,
        code: "UNAUTHORIZED",
      });
    } finally {
      await pool.query("UPDATE fiche_collectes SET retrieval=$1::jsonb WHERE id=$2", [
        retrieval,
        a.modelId,
      ]);
    }
  });
  it("D1 : refuse la reprise humaine survenue après observation", async () => {
    const { reader, context } = await observe();
    try {
      await pool.query("UPDATE conversations SET intervention_mode='human' WHERE id=$1", [
        a.conversationId,
      ]);
      expect(await reader.recheck(context)).toEqual({ ok: false, code: "UNAUTHORIZED" });
    } finally {
      await pool.query("UPDATE conversations SET intervention_mode='ai' WHERE id=$1", [
        a.conversationId,
      ]);
    }
  });
  it("D1 : refuse une conversation sans consentement ou OTP requis", async () => {
    const privacyId = "00000000-0000-0000-0000-000000000001";
    try {
      await pool.query(
        "UPDATE chat_link_channels SET confidentialite_id=$1 WHERE link_id=$2 AND channel='page'",
        [privacyId, a.linkId],
      );
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({ ok: false, code: "UNAUTHORIZED" });
      await pool.query(
        "UPDATE conversations SET consentement_at=now(), confidentialite_id=$1 WHERE id=$2",
        [privacyId, a.conversationId],
      );
      expect((await pgSearchV2Reader(pool).observe(a)).ok).toBe(true);
      await pool.query(
        "UPDATE chat_link_channels SET identification_mode='otp' WHERE link_id=$1 AND channel='page'",
        [a.linkId],
      );
      expect(await pgSearchV2Reader(pool).observe(a)).toEqual({ ok: false, code: "UNAUTHORIZED" });
      await pool.query("UPDATE conversations SET visitor_email_verified_at=now() WHERE id=$1", [
        a.conversationId,
      ]);
      expect((await pgSearchV2Reader(pool).observe(a)).ok).toBe(true);
    } finally {
      await pool.query(
        "UPDATE chat_link_channels SET identification_mode='anonymous', confidentialite_id=NULL WHERE link_id=$1 AND channel='page'",
        [a.linkId],
      );
      await pool.query(
        "UPDATE conversations SET consentement_at=NULL, confidentialite_id=NULL, visitor_email_verified_at=NULL WHERE id=$1",
        [a.conversationId],
      );
    }
  });
});
