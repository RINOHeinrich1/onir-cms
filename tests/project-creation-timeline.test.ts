import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { creationResponse } from "@/app/api/_lib/project-creation-stream";

const journalMock = vi.hoisted(() => ({
  append: vi.fn(async (..._args: unknown[]) => undefined),
}));
vi.mock("@/infrastructure/db/project-creation-journal", () => ({
  appendJournalEvents: journalMock.append,
}));
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => ({}) }));

import { BadGatewayError, ConflictError } from "@/application/errors";
import { reportSavedFailure } from "@/application/use-cases/project-creation/progress";
import type { ProjectCreationPublicState } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import {
  ProjectTimeline,
  projectProgressOutput,
} from "@/components/project-creation/ProjectTimeline";
import { readProjectStream } from "@/components/project-creation/project-stream";
import type { ProgressEvent } from "@/domain/project-creation-progress";

vi.mock("@/app/api/_lib/require-user", () => ({ requireUser: vi.fn() }));
const request = (accept = "text/event-stream") =>
  new Request("http://localhost/api/project-creations", { headers: { accept }, method: "POST" });
const state = {
  status: "confirmed",
  revision: null,
  composition: null,
  plan: null,
  project: null,
} as ProjectCreationPublicState;
describe("Suivi de la création de projet", () => {
  beforeEach(() => {
    journalMock.append.mockClear();
  });
  it("corrèle la même collecte en JSON et SSE avec un identifiant d'exécution serveur", async () => {
    const context = {
      organizationId: "11111111-1111-4111-8111-111111111111",
      actorId: "22222222-2222-4222-8222-222222222222",
      sessionId: "33333333-3333-4333-8333-333333333333",
    };
    const flowId = "44444444-4444-4444-8444-444444444444";
    const attemptId = "55555555-5555-4555-8555-555555555555";
    const sseEvents: ProgressEvent[] = [];
    const sse = await creationResponse(
      new Request(`http://localhost/api/project-creations/${flowId}/compose`, {
        headers: { accept: "text/event-stream" },
        method: "POST",
      }),
      "compose",
      async (observe, meta) => {
        expect(meta?.executionId).toMatch(/^[0-9a-f-]{36}$/);
        observe?.("generation", { attempt: 1, limit: 3, attemptId });
        observe?.("received", { tone: "ok", quality: "measured", tokens: 12, attemptId });
        return { ...state, flowId };
      },
      context,
    );
    const sseResult = await readProjectStream(sse, (e) => sseEvents.push(e));
    expect(sseResult.status).toBe(200);
    expect(sseEvents.map((e) => e.stage)).toEqual(["compose", "generation", "received", "done"]);
    expect(sseEvents[1]).toMatchObject({ attemptId });
    expect(sseEvents[1]?.occurredAt).toBeUndefined();
    expect(journalMock.append).toHaveBeenCalledTimes(1);
    expect(journalMock.append.mock.calls[0]?.[1]).toMatchObject({
      ...context,
      flowId,
      runId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });

    journalMock.append.mockClear();
    const json = await creationResponse(
      new Request(`http://localhost/api/project-creations/${flowId}/compose`, {
        headers: { accept: "application/json" },
        method: "POST",
      }),
      "compose",
      async (observe) => {
        expect(observe).toBeDefined();
        observe?.("generation", { attempt: 1, limit: 3, attemptId });
        return { ...state, flowId };
      },
      context,
    );
    expect(json.status).toBe(200);
    expect(journalMock.append).toHaveBeenCalledTimes(1);
    const jsonEvents = journalMock.append.mock.calls[0]?.[3] as ProgressEvent[];
    expect(jsonEvents.some((e) => e.stage === "generation" && e.attemptId === attemptId)).toBe(
      true,
    );
  });
  it("une panne de télémétrie produit un signal sans rejouer la commande", async () => {
    journalMock.append.mockRejectedValueOnce(new Error("db down"));
    const flowId = "66666666-6666-4666-8666-666666666666";
    const events: ProgressEvent[] = [];
    const run = vi.fn(
      async (
        observe?: (
          stage: "generation" | "received" | "done",
          detail?: Record<string, unknown>,
        ) => void,
      ) => {
        observe?.("generation", { attempt: 1, limit: 2 });
        observe?.("received", { tone: "ok", quality: "measured", tokens: 10 });
        return { ...state, flowId };
      },
    );
    const response = await creationResponse(
      new Request(`http://localhost/api/project-creations/${flowId}/compose`, {
        headers: { accept: "text/event-stream" },
        method: "POST",
      }),
      "compose",
      run as unknown as Parameters<typeof creationResponse>[2],
      {
        organizationId: "11111111-1111-4111-8111-111111111111",
        actorId: "22222222-2222-4222-8222-222222222222",
        sessionId: "33333333-3333-4333-8333-333333333333",
      },
    );
    const result = await readProjectStream(response, (e) => events.push(e));
    expect(result.status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
    expect(
      events.some((event) => event.stage === "journal" && event.rule === "telemetry_write_failed"),
    ).toBe(true);
  });
  it("publie les événements pendant le traitement et conserve les deux tentatives dans le bon ordre", async () => {
    const events: ProgressEvent[] = [];
    let release = () => {};
    const wait = new Promise<void>((r) => {
      release = r;
    });
    const run = vi.fn<Parameters<typeof creationResponse>[2]>(async (observe) => {
      observe?.("generation", { attempt: 1, limit: 2 });
      await wait;
      observe?.("received", {
        quality: "measured",
        tokens: 56,
        metrics: { prompt: 40, output: 16 },
      });
      observe?.("generation_draft", { tone: "warning", rule: "view.source" });
      observe?.("generation", { attempt: 2, limit: 2 });
      observe?.("received", { quality: "estimated", tokens: 43 });
      observe?.("assembly");
      observe?.("assembled", { metrics: { models: 2, views: 1 } });
      return state;
    });
    const res = await creationResponse(request(), "compose", run);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    const result = readProjectStream(res, (e) => events.push(e));
    await vi.waitFor(() => expect(events.map((x) => x.stage)).toEqual(["compose", "generation"]));
    release();
    expect(await (await result).json()).toEqual(state);
    expect(run).toHaveBeenCalledTimes(1);
    expect(events.map((x) => x.stage)).toEqual([
      "compose",
      "generation",
      "received",
      "generation_draft",
      "generation",
      "received",
      "assembly",
      "assembled",
      "done",
    ]);
    const html = renderToStaticMarkup(
      createElement(ProjectTimeline, {
        runs: [
          {
            id: 1,
            start: 0,
            action: "compose",
            finished: 8000,
            events,
            output: ["Vue des commandes"],
          },
        ],
      }),
    );
    for (const label of [
      "Tentative 1/2",
      "Nouvel essai 2/2",
      "view.source",
      "56 tokens mesurés",
      "43 tokens estimés",
      "modèles de fiches · 2",
      "Vue des commandes",
      "ProjectSpec",
      "Coût du tour · 99 tokens mesurés ou estimés",
      "Opérations affichées · 99 tokens",
    ])
      expect(html).toContain(label);
  });
  it("restitue l’étape de rejet et son code sans valeur privée, malgré un transport HTTP 200", async () => {
    const events: ProgressEvent[] = [];
    const res = await creationResponse(request(), "compose", async (observe) => {
      observe?.("draft", {
        rule: "private-token",
        metrics: { models: -2, ...{ private: "private-token" } },
      });
      reportSavedFailure(observe, "generation_draft:view.source");
      throw new BadGatewayError("private-token");
    });
    expect(res.status).toBe(200);
    const logical = await readProjectStream(res, (e) => events.push(e));
    expect(logical.status).toBe(502);
    expect(events.at(-1)).toMatchObject({
      stage: "generation_draft",
      tone: "error",
      rule: "view.source",
    });
    expect(JSON.stringify(events) + (await logical.text())).not.toContain("private-token");
    expect(events[1]?.metrics).toEqual({});
  });
  it("distingue le travail conservé, la correction de galerie et la régénération payante", () => {
    const lines = projectProgressOutput(
      {
        ...state,
        composition: {
          rendering: "template",
          template: { publisherId: "onirtech", key: "a2dm", version: "1.0.0" },
          ready: false,
          collectionOptions: [],
          retryDraft: true,
          resources: { models: ["Formation"], views: [], reusedModels: [] },
          blockers: [
            "La liaison de données obligatoire « gallery » doit être complétée dans le rendu.",
          ],
        },
      },
      "compose",
    );
    expect(lines.join("\n")).toContain("Travail conservé");
    expect(lines).toContain("Corriger la galerie");
    expect(lines).toContain("Modifier mon choix (sans nouvel appel IA)");
    expect(lines).toContain("Régénérer (appel IA payant)");
  });
  it("ne fabrique aucun détail pour les échecs historiques", () => {
    const observer = vi.fn();
    reportSavedFailure(observer, "invalid_generation");
    expect(observer).toHaveBeenCalledWith("invalid_generation", { tone: "error", rule: "" });
  });
  it("conserve le statut 409 métier et sépare deux flux simultanés", async () => {
    const flows = await Promise.all([
      creationResponse(request(), "commit", async () => {
        throw new ConflictError("Version obsolète");
      }),
      creationResponse(request(), "read", async () => state),
    ]);
    const [a, b] = await Promise.all(
      flows.map(async (res) => {
        const events: ProgressEvent[] = [];
        const result = await readProjectStream(res, (e) => events.push(e));
        return [result.status, ...events.map((e) => e.stage)];
      }),
    );
    expect(a).toEqual([409, "commit", "stale"]);
    expect(b).toEqual([200, "read", "done"]);
  });
  it("reste compatible avec les requêtes JSON et leurs codes HTTP", async () => {
    const response = await creationResponse(
      request("application/json"),
      "describe",
      async (observe) => {
        expect(observe).toBeUndefined();
        return state;
      },
    );
    expect(await readProjectStream(response, vi.fn())).toBe(response);
    expect(await response.json()).toEqual(state);
    const failure = await creationResponse(request("*/*"), "resolve", async () => {
      throw new ConflictError("Version obsolète");
    });
    expect(failure.status).toBe(409);
  });
  it("la déconnexion du navigateur ne relance ni n’annule le travail engagé", async () => {
    let release = () => {};
    const wait = new Promise<void>((r) => {
      release = r;
    });
    const finish = vi.fn();
    const response = await creationResponse(request(), "commit", async (observe) => {
      await wait;
      observe?.("committed");
      finish();
      return state;
    });
    await response.body?.cancel();
    release();
    await vi.waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
  });
  it("décode un flux UTF-8 fractionné et refuse une fin sans résultat", async () => {
    const bytes = new TextEncoder().encode(
      ': keep-alive\n\nevent: result\ndata: {"status":200,"body":{"name":"Mécanicien"}}\n\n',
    );
    const res = (data: Uint8Array) =>
      new Response(
        new ReadableStream({
          start(c) {
            for (const b of data) c.enqueue(Uint8Array.of(b));
            c.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    expect(await (await readProjectStream(res(bytes), vi.fn())).json()).toEqual({
      name: "Mécanicien",
    });
    await expect(readProjectStream(res(bytes.slice(0, -1)), vi.fn())).rejects.toThrow(
      "Résultat absent",
    );
  });
});
