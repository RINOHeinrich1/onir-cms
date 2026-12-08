import { afterEach, describe, expect, it, vi } from "vitest";
import { submitChatbotDataDraft } from "@/components/links/chatbot-data-draft";

const draft = {
  records: [
    {
      id: "d1",
      modelKey: "connaissances",
      data: { titre: "Horaires", contenu: "Nouveau contenu" },
    },
  ],
};
function ficheFetch() {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === "/api/fiches-collecte")
      return new Response(JSON.stringify({ fiches: [{ id: "model", key: "connaissances" }] }));
    return new Response(JSON.stringify({ fiche: { id: "k1" } }), {
      status: init?.method === "POST" ? 201 : 200,
    });
  });
}
afterEach(() => vi.unstubAllGlobals());

describe("résolution des conflits de connaissances", () => {
  it("ignore les doublons quand l'utilisateur garde les anciennes", async () => {
    const fetchMock = ficheFetch();
    vi.stubGlobal("fetch", fetchMock);
    const result = await submitChatbotDataDraft(draft, "link-1", [
      { titre: "Horaires", existingId: "k1", existingChatLinkIds: [], action: "keep" },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.skipped).toEqual(["Horaires"]);
  });
  it("met à jour le contenu et rattache le chatbot à une connaissance scopée", async () => {
    const fetchMock = ficheFetch();
    vi.stubGlobal("fetch", fetchMock);
    const result = await submitChatbotDataDraft(draft, "link-1", [
      {
        titre: "Horaires",
        existingId: "k1",
        existingChatLinkIds: ["other-link"],
        action: "update",
      },
    ]);
    const call = fetchMock.mock.calls.find(([url]) => String(url) === "/api/fiches/k1");
    expect(call).toBeDefined();
    const body = JSON.parse(String((call?.[1] as RequestInit | undefined)?.body)) as {
      data: { contenu: string };
      chatLinkIds: string[];
    };
    expect(body.data.contenu).toBe("Nouveau contenu");
    expect(body.chatLinkIds).toEqual(["other-link", "link-1"]);
    expect(result.updated).toBe(1);
  });
  it("ne rétrécit pas la portée d'une connaissance globale", async () => {
    const fetchMock = ficheFetch();
    vi.stubGlobal("fetch", fetchMock);
    await submitChatbotDataDraft(draft, "link-1", [
      { titre: "Horaires", existingId: "k1", existingChatLinkIds: [], action: "update" },
    ]);
    const call = fetchMock.mock.calls.find(([url]) => String(url) === "/api/fiches/k1");
    const body = JSON.parse(String((call?.[1] as RequestInit | undefined)?.body)) as {
      data: { contenu: string };
      chatLinkIds?: string[];
    };
    expect(body.data.contenu).toBe("Nouveau contenu");
    expect(body.chatLinkIds).toBeUndefined();
  });
});
