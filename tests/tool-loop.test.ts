import { describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@/application/errors";
import type { AiClient, AiCompletionInput, AiToolCompletion } from "@/application/ports/ai-client";
import { SAFE_TRUNCATED_REPLY } from "@/application/use-cases/chat/reply-length";
import {
  FICHE_TOOL_DEFINITIONS,
  parseToolArguments,
  runToolLoop,
  toModelItems,
  toTemplateBlocks,
} from "@/application/use-cases/chat/tool-loop";

const TOOLS = [
  {
    name: "search_fiches",
    description: "Recherche des fiches.",
    parameters: { type: "object", properties: {} },
  },
];

const FIELDS = [
  { key: "titre", label: "Titre", type: "text" as const, value: "Maison A" },
  { key: "loyer", label: "Loyer", type: "number" as const, value: 1200, unit: "€" },
];

const SEARCH_RESULT = {
  items: [
    {
      ficheId: "f1",
      fields: FIELDS,
      statusKey: "publie",
    },
  ],
  total: 1,
  hasMore: false,
  page: { limit: 10, offset: 0 },
};

function toolCompletion(overrides: Partial<AiToolCompletion> = {}): AiToolCompletion {
  return { content: "", toolCalls: [], finishReason: "stop", ...overrides };
}

function client(overrides: Partial<AiClient> = {}): AiClient {
  return {
    complete: vi.fn(async () => "Réponse par défaut"),
    ...overrides,
  };
}

describe("runToolLoop — tool calling natif", () => {
  it("exécute un outil, renvoie le résultat au modèle et produit des blocs", async () => {
    const executeTool = vi.fn(async () => SEARCH_RESULT);
    const completeWithTools = vi
      .fn<(input: AiCompletionInput) => Promise<AiToolCompletion>>()
      .mockResolvedValueOnce(
        toolCompletion({
          toolCalls: [
            {
              id: "call_1",
              name: "search_fiches",
              arguments: '{"ficheTypes":["maison"]}',
            },
          ],
          finishReason: "tool_calls",
        }),
      )
      .mockResolvedValueOnce(toolCompletion({ content: "J'ai trouvé une maison." }));
    const ai = client({
      completeWithTools,
      capabilities: {
        reasoningControl: "none",
        supportsReasoningToggle: false,
        structuredOutput: "prompt",
        supportsToolCalling: true,
      },
    });

    const output = await runToolLoop({
      ai,
      system: "Système",
      messages: [{ role: "user", content: "Cherche une maison" }],
      supportsToolCalling: true,
      tools: TOOLS,
      executeTool,
    });

    expect(executeTool).toHaveBeenCalledWith("search_fiches", { ficheTypes: ["maison"] });
    expect(output.toolCallCount).toBe(1);
    expect(output.content).toBe("J'ai trouvé une maison.");
    expect(output.blocks[0]).toMatchObject({
      type: "tool_search_result",
      contractVersion: 1,
      tool: "search_fiches",
    });
    expect(output.blocks.at(-1)).toEqual({ type: "text", text: "J'ai trouvé une maison." });

    // Le message `tool` envoyé au modèle ne contient ni statut ni champ fichier.
    const secondCall = completeWithTools.mock.calls[1]?.[0];
    const toolMessage = secondCall?.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(String(toolMessage?.content)).not.toContain("statusKey");
    expect(String(toolMessage?.content)).not.toContain("publie");
  });

  it("borne la boucle à deux appels d'outil puis répond sans outil", async () => {
    const executeTool = vi.fn(async () => ({ total: 2 }));
    const completeWithTools = vi.fn(async () =>
      toolCompletion({
        toolCalls: [{ id: "c", name: "count_fiches", arguments: "{}" }],
        finishReason: "tool_calls",
      }),
    );
    const complete = vi.fn(async () => "Réponse finale sans outil");
    const ai = client({ completeWithTools, complete });

    const output = await runToolLoop({
      ai,
      system: "Système",
      messages: [],
      supportsToolCalling: true,
      tools: TOOLS,
      executeTool,
      maxToolCalls: 10,
    });

    expect(executeTool).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(output.toolCallCount).toBe(2);
    expect(output.content).toBe("Réponse finale sans outil");
  });

  it("n'exécute pas un outil quand ses arguments JSON sont invalides", async () => {
    const executeTool = vi.fn(async () => ({ total: 0 }));
    const completeWithTools = vi
      .fn<(input: AiCompletionInput) => Promise<AiToolCompletion>>()
      .mockResolvedValueOnce(
        toolCompletion({
          toolCalls: [{ id: "c", name: "search_fiches", arguments: "{oops" }],
        }),
      )
      .mockResolvedValueOnce(toolCompletion({ content: "Je reformule." }));
    const ai = client({ completeWithTools });

    const output = await runToolLoop({
      ai,
      system: "Système",
      messages: [],
      supportsToolCalling: true,
      tools: TOOLS,
      executeTool,
    });

    expect(executeTool).not.toHaveBeenCalled();
    expect(output.content).toBe("Je reformule.");
  });
});

describe("runToolLoop — planner JSON de secours", () => {
  it("exécute l'action planner puis la réponse finale", async () => {
    const executeTool = vi.fn(async () => SEARCH_RESULT);
    const complete = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('{"action":"search_fiches","arguments":{"query":"maison"}}')
      .mockResolvedValueOnce('{"action":"final","text":"Voici une maison."}');
    const ai = client({ complete });

    const output = await runToolLoop({
      ai,
      system: "Système",
      messages: [],
      supportsToolCalling: false,
      tools: TOOLS,
      executeTool,
    });

    expect(executeTool).toHaveBeenCalledWith("search_fiches", { query: "maison" });
    expect(output.toolCallCount).toBe(1);
    expect(output.content).toBe("Voici une maison.");
    expect(output.blocks[0]?.type).toBe("tool_search_result");
  });

  it("retente une fois un JSON invalide puis répond sans outil", async () => {
    const executeTool = vi.fn(async () => SEARCH_RESULT);
    const complete = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("pas du json")
      .mockResolvedValueOnce("toujours pas")
      .mockResolvedValueOnce("Réponse sans outil");
    const ai = client({ complete });

    const output = await runToolLoop({
      ai,
      system: "Système",
      messages: [],
      supportsToolCalling: false,
      tools: TOOLS,
      executeTool,
    });

    expect(executeTool).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(3);
    expect(output.content).toBe("Réponse sans outil");
    expect(output.blocks).toEqual([{ type: "text", text: "Réponse sans outil" }]);
  });
});

describe("runToolLoop — stabilisation des sorties tronquées", () => {
  const partial = "Réponse partielle à ne jamais publier";
  const nativeAction = toolCompletion({
    toolCalls: [{ id: "c", name: "search_fiches", arguments: "{}" }],
    finishReason: "tool_calls",
  });
  const plannerAction = '{"action":"search_fiches","arguments":{}}';
  function observedReply(content: string, reason = "stop") {
    return async (input: AiCompletionInput) => {
      input.onFinishReason?.(reason);
      return content;
    };
  }
  function setup(ai: AiClient, native: boolean, maxToolCalls = 2) {
    const executeTool = vi.fn(async () => SEARCH_RESULT);
    const run = () =>
      runToolLoop({
        ai,
        system: "Système",
        messages: [],
        maxTokens: 400,
        supportsToolCalling: native,
        tools: TOOLS,
        executeTool,
        maxToolCalls,
      });
    return { executeTool, run };
  }
  function expectSafe(output: Awaited<ReturnType<typeof runToolLoop>>, count: number) {
    expect(output.content).toBe(SAFE_TRUNCATED_REPLY);
    expect(output.toolCallCount).toBe(count);
    expect(output.blocks.at(-1)).toEqual({ type: "text", text: SAFE_TRUNCATED_REPLY });
    expect(JSON.stringify(output)).not.toContain(partial);
    if (count > 0) expect(output.blocks[0]?.type).toBe("tool_search_result");
  }
  it("écarte le texte natif tronqué après un outil, sans nouvel appel", async () => {
    const completeWithTools = vi
      .fn<(input: AiCompletionInput) => Promise<AiToolCompletion>>()
      .mockResolvedValueOnce(nativeAction)
      .mockResolvedValueOnce(toolCompletion({ content: partial, finishReason: "length" }));
    const ai = client({ completeWithTools });
    const { executeTool, run } = setup(ai, true);
    expectSafe(await run(), 1);
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(completeWithTools).toHaveBeenCalledTimes(2);
    expect(ai.complete).not.toHaveBeenCalled();
  });
  it("n'exécute aucun appel natif issu d'une sortie length", async () => {
    const completeWithTools = vi.fn(async () => ({ ...nativeAction, finishReason: "length" }));
    const ai = client({ completeWithTools });
    const { executeTool, run } = setup(ai, true);
    expectSafe(await run(), 0);
    expect(executeTool).not.toHaveBeenCalled();
  });
  it("traite une sortie native vide length puis rejetée", async () => {
    const completeWithTools = vi
      .fn<(input: AiCompletionInput) => Promise<AiToolCompletion>>()
      .mockResolvedValueOnce(nativeAction)
      .mockImplementationOnce(async (input) => {
        input.onFinishReason?.("length");
        throw new Error("Réponse IA vide");
      });
    const { executeTool, run } = setup(client({ completeWithTools }), true);
    expectSafe(await run(), 1);
    expect(executeTool).toHaveBeenCalledTimes(1);
  });
  it.each(["final", "tool"] as const)("refuse le JSON planner tronqué (%s)", async (kind) => {
    const raw =
      kind === "final" ? JSON.stringify({ action: "final", text: partial }) : plannerAction;
    const complete = vi
      .fn<(input: AiCompletionInput) => Promise<string>>()
      .mockImplementationOnce(observedReply(plannerAction))
      .mockImplementationOnce(observedReply(raw, "length"));
    const { executeTool, run } = setup(client({ complete }), false);
    expectSafe(await run(), 1);
    expect(executeTool).toHaveBeenCalledTimes(1);
  });
  it("arrête le planner si sa correction JSON est tronquée", async () => {
    const complete = vi
      .fn<(input: AiCompletionInput) => Promise<string>>()
      .mockImplementationOnce(observedReply(plannerAction))
      .mockImplementationOnce(observedReply("JSON invalide"))
      .mockImplementationOnce(observedReply(plannerAction, "length"));
    const { executeTool, run } = setup(client({ complete }), false);
    expectSafe(await run(), 1);
    expect(executeTool).toHaveBeenCalledTimes(1);
  });
  it.each([true, false])("écarte plainAnswer tronqué (natif=%s)", async (native) => {
    const complete = vi.fn<(input: AiCompletionInput) => Promise<string>>();
    if (!native) complete.mockImplementationOnce(observedReply(plannerAction));
    complete.mockImplementationOnce(observedReply(partial, "length"));
    const completeWithTools = vi.fn(async () => nativeAction);
    const { executeTool, run } = setup(client({ complete, completeWithTools }), native, 1);
    expectSafe(await run(), 1);
    expect(executeTool).toHaveBeenCalledTimes(1);
  });
  it("ne masque pas une erreur d'autorisation pendant la synthèse", async () => {
    const complete = vi.fn(async () => {
      throw new ForbiddenError();
    });
    const { executeTool, run } = setup(
      client({ complete, completeWithTools: vi.fn(async () => nativeAction) }),
      true,
      1,
    );
    await expect(run()).rejects.toBeInstanceOf(ForbiddenError);
    expect(executeTool).toHaveBeenCalledTimes(1);
  });
});

describe("ADR-0170 — formulation des résultats d'outils", () => {
  const cases = [
    {
      tool: "count_fiches",
      result: { total: 3 },
      language: "English",
      text: "I found three records.",
    },
    {
      tool: "list_fiche_types",
      result: [{ key: "hotel", label: "Hotel" }],
      language: "Deutsch",
      text: "Verfügbarer Typ: Hotel.",
    },
    {
      tool: "count_fiches",
      result: { total: 0 },
      language: "English",
      text: "No matching records.",
    },
    {
      tool: "count_fiches",
      result: { error: "Service indisponible" },
      language: "English",
      text: "The search is temporarily unavailable.",
    },
  ];
  it.each(cases)("utilise la formulation existante (natif) : $tool", async (entry) => {
    const executeTool = vi.fn(async () => entry.result);
    const completeWithTools = vi
      .fn<(input: AiCompletionInput) => Promise<AiToolCompletion>>()
      .mockResolvedValueOnce(
        toolCompletion({
          toolCalls: [{ id: "call", name: entry.tool, arguments: "{}" }],
          finishReason: "tool_calls",
        }),
      )
      .mockResolvedValueOnce(toolCompletion({ content: entry.text }));
    const ai = client({ completeWithTools });
    const system = `Always answer in ${entry.language}.`;
    const output = await runToolLoop({
      ai,
      system,
      messages: [],
      supportsToolCalling: true,
      tools: FICHE_TOOL_DEFINITIONS,
      executeTool,
    });
    expect(output.content).toBe(entry.text);
    expect(output.blocks).toEqual([{ type: "text", text: entry.text }]);
    expect(completeWithTools).toHaveBeenCalledTimes(2);
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(ai.complete).not.toHaveBeenCalled();
    const final = completeWithTools.mock.calls[1]?.[0];
    expect(final?.system).toContain(system);
    expect(JSON.parse(final?.messages.at(-1)?.content ?? "null")).toEqual(entry.result);
  });
  it.each(cases)("utilise la formulation existante (planner) : $tool", async (entry) => {
    const executeTool = vi.fn(async () => entry.result);
    const complete = vi
      .fn<(input: AiCompletionInput) => Promise<string>>()
      .mockResolvedValueOnce(JSON.stringify({ action: entry.tool, arguments: {} }))
      .mockResolvedValueOnce(JSON.stringify({ action: "final", text: entry.text }));
    const system = `Always answer in ${entry.language}.`;
    const output = await runToolLoop({
      ai: client({ complete }),
      system,
      messages: [],
      supportsToolCalling: false,
      tools: FICHE_TOOL_DEFINITIONS,
      executeTool,
    });
    expect(output.content).toBe(entry.text);
    expect(output.blocks).toEqual([{ type: "text", text: entry.text }]);
    expect(complete).toHaveBeenCalledTimes(2);
    const final = complete.mock.calls[1]?.[0];
    expect(final?.system).toContain(system);
    expect(final?.messages.at(-1)?.content).toContain(JSON.stringify(entry.result));
  });
  it("conserve les types dans le secours ultime si la formulation échoue", async () => {
    const executeTool = vi.fn(async () => [{ key: "hotel", label: "Hotel" }]);
    const completeWithTools = vi.fn(async () =>
      toolCompletion({
        toolCalls: [{ id: "call", name: "list_fiche_types", arguments: "{}" }],
        finishReason: "tool_calls",
      }),
    );
    const complete = vi.fn(async () => "");
    const output = await runToolLoop({
      ai: client({ complete, completeWithTools }),
      system: "Always answer in English.",
      messages: [],
      supportsToolCalling: true,
      tools: FICHE_TOOL_DEFINITIONS,
      executeTool,
      maxToolCalls: 1,
    });
    expect(output.content).toBe("Types de fiches : Hotel");
    expect(output.blocks).toEqual([{ type: "text", text: output.content }]);
  });
});

describe("projections et parsing", () => {
  it("la projection modèle retire statuts et champs fichier", () => {
    const projected = toModelItems({
      ...SEARCH_RESULT,
      items: [
        {
          ficheId: "f1",
          fields: [...FIELDS, { key: "cin", label: "CIN", type: "file", value: "secret.pdf" }],
          statusKey: "publie",
        },
      ],
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).toContain("Maison A");
    expect(serialized).not.toContain("statusKey");
    expect(serialized).not.toContain("secret.pdf");
    expect(serialized).not.toContain("file");
  });

  it("la projection template produit des champs typés sans texte statique pour count ou types", () => {
    const blocks = toTemplateBlocks("search_fiches", SEARCH_RESULT);
    expect(blocks[0]).toMatchObject({ type: "tool_search_result", tool: "search_fiches" });
    expect(toTemplateBlocks("count_fiches", { total: 3 })).toEqual([]);
    expect(toTemplateBlocks("list_fiche_types", [{ key: "hotel", label: "Hotel" }])).toEqual([]);
  });

  it("parseToolArguments refuse un JSON non-objet", () => {
    expect(parseToolArguments("{oops")).toEqual({ ok: false, error: "Arguments JSON invalides" });
    expect(parseToolArguments("[1]")).toEqual({
      ok: false,
      error: "Arguments JSON : objet attendu",
    });
    expect(parseToolArguments("")).toEqual({ ok: true, value: {} });
    expect(parseToolArguments('{"limit":5}')).toEqual({ ok: true, value: { limit: 5 } });
  });
});
