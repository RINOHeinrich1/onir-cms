import { describe, expect, it } from "vitest";
import {
  mergeTemplateMessages,
  waitForSourceRetry,
} from "@/components/templates/template-message-sync";
import type { TemplateMessage } from "@/domain/template-contract";
import { createMockContext } from "../packages/template-sdk/src/testing/create-mock-context";

const base: TemplateMessage = {
  id: "message",
  role: "assistant",
  content: "Texte initial",
  medias: [],
  at: "2026-01-01T00:00:00.000Z",
};
const pending: TemplateMessage = { ...base, sourceEnrichment: "pending" };
const completed: TemplateMessage = {
  ...base,
  sourceEnrichment: "completed",
  sources: [{ id: "source", modelKey: "catalogue", label: "Catalogue", fields: [] }],
};
const knowledge = [{ ref: "k1", titre: "Documentation" }];

describe("synchronisation des messages du Host — lot 06", () => {
  it("ne perd ni les sources ni les connaissances lorsque le POST arrive après le SSE", () => {
    expect(mergeTemplateMessages([completed], [{ ...pending, knowledge }])).toEqual([
      { ...completed, knowledge },
    ]);
  });
  it("conserve les connaissances si le SSE arrive après le POST", () => {
    expect(mergeTemplateMessages([{ ...pending, knowledge }], [completed])).toEqual([
      { ...completed, knowledge },
    ]);
  });
  it("un snapshot sans état ne rétablit pas un message enrichi", () => {
    expect(mergeTemplateMessages([completed], [base])).toEqual([completed]);
  });
  it("un résultat vide terminal ne repasse pas en pending", () => {
    const empty: TemplateMessage = { ...base, sourceEnrichment: "empty" };
    expect(mergeTemplateMessages([empty], [pending])).toEqual([empty]);
  });
  it("accepte le renouvellement des sources par un snapshot du même état", () => {
    const refreshed = { ...completed, sources: [] };
    expect(mergeTemplateMessages([completed], [refreshed])).toEqual([refreshed]);
  });
  it("ne confond pas une liste de connaissances vide avec une absence", () => {
    expect(mergeTemplateMessages([{ ...base, knowledge }], [{ ...base, knowledge: [] }])).toEqual([
      { ...base, knowledge: [] },
    ]);
  });
  it("déduplique et ordonne les messages du rattrapage SSE", () => {
    const later = { ...base, id: "later", at: "2026-01-02T00:00:00.000Z" };
    expect(mergeTemplateMessages([later, completed], [pending, later])).toEqual([completed, later]);
  });
  it("interrompt immédiatement l'attente lorsque le Host change de conversation", async () => {
    const abort = new AbortController();
    const wait = waitForSourceRetry(60_000, abort.signal);
    abort.abort();
    await wait;
    await waitForSourceRetry(60_000, abort.signal);
    expect(abort.signal.aborted).toBe(true);
  });
  it("le mock SDK conserve les états du cycle de vie et les sources", () => {
    const ctx = createMockContext({
      state: { messages: [pending, completed, { ...base, sourceEnrichment: "empty" }, base] },
    });
    expect(ctx.state.messages.map((message) => message.sourceEnrichment)).toEqual([
      "pending",
      "completed",
      "empty",
      undefined,
    ]);
    expect(ctx.state.messages[1]?.sources).toEqual(completed.sources);
  });
});
