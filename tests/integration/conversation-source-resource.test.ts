import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/chat/source-resource/route";
import { sourceResourceDigest } from "@/application/use-cases/chat/conversation-source-projection";
import { defaultChatbotDataSelection } from "@/domain/entities/chatbot-config";
import {
  defaultChatbotInformationSources,
  type FieldUsage,
} from "@/domain/entities/chatbot-information";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import {
  type SourceResourceAccess,
  signedSourceResourceUrl,
} from "@/lib/conversation-source-token";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
const storage = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => pool }));
vi.mock("@/infrastructure/storage", () => ({ mediaStorage: () => storage }));
vi.mock("@/infrastructure/config/app-secrets", () => ({
  sessionSecret: () => "integration-source-secret",
}));

let org: string;
let other: string;
let link: string;
let model: string;
let foreign: string;
let sourceId: string;
let key: string;
let access: SourceResourceAccess;
let url: string;
const modelKey = "resource-integration";
const childKey = "resource-child";
const pdf = Buffer.from("%PDF-1.7\nexample");

async function insertLink(organizationId: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO chat_links (organization_id, token_hash, type, label) VALUES ($1, $2, 'standard', 'Source test') RETURNING id",
    [organizationId, randomUUID()],
  );
  if (rows[0] === undefined) throw new Error("Lien de test absent");
  return rows[0].id;
}

async function insertModel(organizationId: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO fiche_collectes (organization_id, key, label, fields) VALUES ($1, $2, 'Resource test', $3) RETURNING id",
    [
      organizationId,
      modelKey,
      JSON.stringify([
        { name: "photo", label: "Photo", type: "image", required: false },
        { name: "manual", label: "Manual", type: "file", required: false },
        {
          name: "rows",
          label: "Rows",
          type: "tableau_de_fiches",
          ficheKey: childKey,
          required: false,
        },
      ]),
    ],
  );
  if (rows[0] === undefined) throw new Error("Modèle de test absent");
  return rows[0].id;
}

async function configure(
  usage: FieldUsage,
  enabled = true,
  selected?: string[],
  extra: Record<string, FieldUsage> = {},
): Promise<void> {
  const informationSources = defaultChatbotInformationSources();
  informationSources.dataSources = {
    models: {
      [modelKey]: {
        enabled,
        mode: selected === undefined ? "all" : "selected",
        ficheIds: selected ?? [],
        fieldUsage: { photo: usage, ...extra },
      },
    },
  };
  await pgChatbotConfigRepository(pool, { bypassCache: true }).createVersion(
    org,
    link,
    {
      behaviorMode: "guided",
      mission: "inform",
      informationSources,
      systemPrompt: "Test",
      simple: {
        role: "",
        objective: "",
        language: { mode: "auto" },
        tone: "",
        guardrails: [],
        extraInstructions: "",
      },
      fiches: [],
      dataSelection: defaultChatbotDataSelection(),
    },
    null,
  );
}

function request(path = url): Promise<Response> {
  return GET(new Request(new URL(path, "http://localhost")));
}

beforeAll(async () => {
  pool = await setupDb();
  org = await makeOrganization(pool, "Source tenant A");
  other = await makeOrganization(pool, "Source tenant B");
  await pool.query(
    "INSERT INTO fiche_collectes (organization_id, key, label, fields) VALUES ($1,$2,'Child',$3)",
    [
      org,
      childKey,
      JSON.stringify([{ name: "manual", label: "Manual", type: "file", required: false }]),
    ],
  );
  model = await insertModel(org);
  const otherModel = await insertModel(other);
  const foreignFiche = await pgFicheRepository(pool).create(other, {
    conversationId: null,
    prospectId: null,
    createdBy: null,
    ficheCollecteId: otherModel,
    ficheKey: modelKey,
    scopeMode: "global",
    data: { photo: `orgs/${other}/${randomUUID()}.png` },
  });
  foreign = foreignFiche.id;
});

afterAll(async () => {
  await pool?.end();
});

beforeEach(async () => {
  link = await insertLink(org);
  key = `orgs/${org}/${randomUUID()}.png`;
  const fiche = await pgFicheRepository(pool).create(org, {
    conversationId: null,
    prospectId: null,
    createdBy: null,
    ficheCollecteId: model,
    ficheKey: modelKey,
    scopeMode: "restricted",
    chatLinkIds: [link],
    data: { photo: key },
  });
  sourceId = fiche.id;
  await configure("context_and_source");
  access = {
    organizationId: org,
    linkId: link,
    sourceId,
    modelKey,
    fieldKey: "photo",
    digest: sourceResourceDigest(key),
  };
  url = signedSourceResourceUrl(access);
  storage.read.mockReset();
  storage.read.mockResolvedValue({ data: Buffer.from([1, 2, 3]), contentType: "image/png" });
});

async function denied(path = url): Promise<void> {
  const response = await request(path);
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(storage.read).not.toHaveBeenCalled();
}

async function registeredPdf(): Promise<string> {
  const path = `orgs/${org}/fiche-resources/${randomUUID()}.pdf`;
  await pgFicheResourceRepository(pool).register(org, path, "application/pdf", pdf.length);
  storage.read.mockResolvedValue({ data: pdf, contentType: "application/pdf" });
  return path;
}

function nestedUrl(path: string, locator = "rows[1].manual"): string {
  return signedSourceResourceUrl({
    ...access,
    fieldKey: "rows.manual",
    locator,
    digest: sourceResourceDigest(path),
  });
}

describe("GET source-resource — route avec repositories PostgreSQL réels", () => {
  it("sert uniquement la ressource signée avec les en-têtes de sécurité", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(storage.read).toHaveBeenCalledWith(key);
  });
  it("refuse un jeton expiré", async () => {
    const expired = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 2 * 60 * 60 * 1000);
    let path: string;
    try {
      path = signedSourceResourceUrl(access);
    } finally {
      expired.mockRestore();
    }
    await denied(path);
  });
  it.each(["excluded", "context"] as const)(
    "revalide la politique après émission : %s",
    async (usage) => {
      await configure(usage);
      await denied();
    },
  );
  it("refuse un modèle désactivé", async () => {
    await configure("context_and_source", false);
    await denied();
  });
  it("refuse une sélection qui ne contient plus la fiche", async () => {
    await configure("context_and_source", true, []);
    await denied();
  });
  it("refuse une fiche d’un autre tenant même avec un jeton signé", async () => {
    await denied(signedSourceResourceUrl({ ...access, sourceId: foreign }));
  });
  it("refuse la portée révoquée après émission", async () => {
    await pgFicheRepository(pool).update(org, sourceId, { chatLinkIds: [] });
    await denied();
  });
  it("refuse un chatbot désactivé", async () => {
    await pool.query("UPDATE chat_links SET actif = false WHERE id = $1", [link]);
    await denied();
  });
  it("refuse un fichier remplacé dans la fiche", async () => {
    await pgFicheRepository(pool).update(org, sourceId, {
      data: { photo: `orgs/${org}/${randomUUID()}.png` },
    });
    await denied();
  });
  it("refuse une fiche supprimée", async () => {
    await pool.query("DELETE FROM fiches WHERE id = $1", [sourceId]);
    await denied();
  });
  it("refuse un jeton modifié pour un autre chatbot", async () => {
    const tampered = new URL(url, "http://localhost");
    tampered.searchParams.set("linkId", await insertLink(org));
    await denied(tampered.toString());
  });
  it("sert un PDF enregistré en racine et refuse le même accès sans locator v2", async () => {
    const path = await registeredPdf();
    await pgFicheRepository(pool).update(org, sourceId, { data: { manual: path } });
    await configure("context_and_source", true, undefined, { manual: "context_and_source" });
    const rootAccess = { ...access, fieldKey: "manual", digest: sourceResourceDigest(path) };
    await denied(signedSourceResourceUrl(rootAccess));
    const result = await request(signedSourceResourceUrl({ ...rootAccess, locator: "manual" }));
    expect(result.status).toBe(200);
    expect(result.headers.get("content-disposition")).toContain("attachment");
    expect(storage.read).toHaveBeenCalledWith(path, "fiche-resource");
  });
  it("revalide les deux politiques et la ligne originale d'une ressource imbriquée", async () => {
    const path = await registeredPdf();
    await pgFicheRepository(pool).update(org, sourceId, { data: { rows: [{}, { manual: path }] } });
    const allowed = { rows: "context_and_source", "rows.manual": "context_and_source" } as const;
    await configure("context_and_source", true, undefined, allowed);
    const signed = nestedUrl(path);
    const result = await GET(
      new Request(new URL(signed, "http://localhost"), { headers: { Range: "bytes=0-3" } }),
    );
    expect(result.status).toBe(206);
    expect(await result.text()).toBe("%PDF");
    storage.read.mockClear();
    await denied(nestedUrl(path, "rows[0].manual"));
    await configure("context_and_source", true, undefined, { ...allowed, rows: "context" });
    await denied(signed);
    await configure("context_and_source", true, undefined, {
      ...allowed,
      "rows.manual": "excluded",
    });
    await denied(signed);
    await configure("context_and_source", true, undefined, allowed);
    await pgFicheRepository(pool).update(org, sourceId, { data: { rows: [{ manual: path }, {}] } });
    await denied(signed);
  });
  it("permet la lecture des octets opaques par un template et conserve les contrôles du jeton", async () => {
    const path = `orgs/${org}/fiche-resources/${randomUUID()}.opaque-glb`;
    const data = Buffer.from("glTFopaque");
    await pgFicheResourceRepository(pool).register(
      org,
      path,
      "application/octet-stream",
      data.length,
    );
    storage.read.mockResolvedValue({ data, contentType: "application/octet-stream" });
    await pgFicheRepository(pool).update(org, sourceId, { data: { rows: [{}, { manual: path }] } });
    const allowed = { rows: "context_and_source", "rows.manual": "context_and_source" } as const;
    await configure("context_and_source", true, undefined, allowed);
    const opaqueAccess = {
      ...access,
      fieldKey: "rows.manual",
      locator: "rows[1].manual",
      digest: sourceResourceDigest(path),
      extension: "glb",
    };
    const signed = signedSourceResourceUrl(opaqueAccess);
    const response = await GET(
      new Request(new URL(signed, "http://localhost"), { headers: { Origin: "null" } }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="document.glb"');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(data);
    storage.read.mockClear();
    const tampered = new URL(signed, "http://localhost");
    tampered.searchParams.set("extension", "stl");
    await denied(tampered.toString());
    await denied(signedSourceResourceUrl({ ...opaqueAccess, extension: "stl" }));
    await configure("context_and_source", true, undefined, {
      ...allowed,
      "rows.manual": "context",
    });
    await denied(signed);
  });
  it("refuse une référence non enregistrée et ne lit jamais le stockage", async () => {
    const path = `orgs/${org}/fiche-resources/${randomUUID()}.pdf`;
    await pgFicheRepository(pool).update(org, sourceId, { data: { rows: [{}, { manual: path }] } });
    await configure("context_and_source", true, undefined, {
      rows: "context_and_source",
      "rows.manual": "context_and_source",
    });
    await denied(nestedUrl(path));
  });
  it("refuse un MIME ou un poids qui diffère du registre", async () => {
    const path = await registeredPdf();
    await pgFicheRepository(pool).update(org, sourceId, { data: { rows: [{}, { manual: path }] } });
    await configure("context_and_source", true, undefined, {
      rows: "context_and_source",
      "rows.manual": "context_and_source",
    });
    storage.read.mockResolvedValue({ data: pdf, contentType: "text/html" });
    expect((await request(nestedUrl(path))).status).toBe(404);
    storage.read.mockResolvedValue({ data: Buffer.from("%PDF-"), contentType: "application/pdf" });
    expect((await request(nestedUrl(path))).status).toBe(404);
  });
});
