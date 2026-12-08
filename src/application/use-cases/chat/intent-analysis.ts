import type { AiClient } from "@/application/ports/ai-client";
import type { ChatMessage } from "@/domain/entities/chat";
import type {
  ChatbotInformationSources,
  ChatbotMission,
} from "@/domain/entities/chatbot-information";
import type { InformationSourceKey } from "./runtime-plan";

export type SourcePlan = {
  source: InformationSourceKey;
  query: string;
};

export type IntentAnalysis = {
  intent: "inform" | "collect" | "clarify";
  confidence: number;
  needsSources: boolean;
  sources: SourcePlan[];
  fallback: boolean;
  explicitResourceRequest?: boolean;
  deferredModelKeys?: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sourceCatalog(
  sources: ChatbotInformationSources,
  allowed: InformationSourceKey[],
): string {
  if (!allowed.includes("data")) return "";
  const models = Object.entries(sources.dataSources?.models ?? {})
    .filter(([, source]) => source.enabled)
    .map(([modelKey]) => modelKey);
  return `- data : données unifiées des modèles ${models.join(", ")}`;
}

function parseSources(value: unknown, allowed: InformationSourceKey[]): SourcePlan[] {
  if (!Array.isArray(value)) return [];
  const result: SourcePlan[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    if (entry.source !== "data" || !allowed.includes(entry.source) || seen.has(entry.source))
      continue;
    seen.add(entry.source);
    result.push({ source: "data", query: text(entry.query) });
  }
  return result;
}

/**
 * Analyse d'intention bornée (ADR-0068 §5.2). Elle ne répond jamais à la
 * question : elle choisit une intention et un plan de sources.
 */
export async function analyzeChatbotIntent(input: {
  ai: AiClient;
  message: string;
  history: readonly ChatMessage[];
  mission: ChatbotMission;
  sources: ChatbotInformationSources;
  allowedSources: InformationSourceKey[];
  collectionActive: boolean;
  deferredEligibleModels?: readonly string[];
}): Promise<IntentAnalysis> {
  const allowed = input.allowedSources.filter((source) => source === "data");
  const allowedIntents =
    input.mission === "hybrid" ? ["inform", "collect", "clarify"] : ["inform", "clarify"];
  const history = input.history
    .slice(-8)
    .map((message) => `${message.role === "user" ? "Visiteur" : "Assistant"} : ${message.content}`)
    .join("\n");
  const deferredEligible = input.deferredEligibleModels ?? [];
  const system = [
    "Tu es un routeur d'intention pour un chatbot.",
    "Tu ne réponds jamais à la question du visiteur.",
    "Tu renvoies uniquement un JSON strict.",
    `Missions autorisées : ${allowedIntents.join(", ")}.`,
    "Règles :",
    "- inform : le visiteur demande une information, une liste, un contact, une recommandation ou un média.",
    "- collect : le visiteur veut explicitement créer, inscrire ou compléter une fiche.",
    "- clarify : la demande est ambiguë ou il manque une information pour choisir.",
    "- Une demande mixte commence par inform, pas par collect.",
    "- Une collecte active et une réponse à la dernière question de collecte privilégient collect.",
    "- Tu ne peux utiliser que les sources listées.",
    "- Si aucune source n'est nécessaire (politesse), mets needsSources=false et sources=[].",
    "",
    "Sources disponibles :",
    sourceCatalog(input.sources, allowed),
    "",
    ...(deferredEligible.length === 0
      ? []
      : [
          `Modèles autorisés à être recherchés après la réponse : ${JSON.stringify(deferredEligible)}.`,
          "Ajoute explicitResourceRequest (booléen) et deferredModelKeys (tableau de clés). Une demande explicite de fiche, liste, recommandation, document ou ressource, une référence à une réponse précédente, ou toute incertitude => deferredModelKeys=[].",
          "Ne reporte un modèle que si ses données sont strictement facultatives, sans incidence sur la justesse ou la complétude du texte. Ne reporte jamais les modèles nécessaires à établir la réponse. En cas de doute, retourne une liste vide.",
        ]),
    deferredEligible.length === 0
      ? 'Format : {"intent":"inform|collect|clarify","confidence":0..1,"needsSources":true|false,"sources":[{"source":"data","query":"..."}]}'
      : 'Format : {"intent":"inform|collect|clarify","confidence":0..1,"needsSources":true|false,"sources":[{"source":"data","query":"..."}],"explicitResourceRequest":true|false,"deferredModelKeys":["..."]}',
  ].join("\n");
  let raw: string;
  try {
    raw = await input.ai.complete({
      system,
      messages: [
        {
          role: "user",
          content: [
            `Mission : ${input.mission}`,
            `Collecte active : ${input.collectionActive ? "oui" : "non"}`,
            `Historique :\n${history || "(vide)"}`,
            `Message : ${input.message}`,
          ].join("\n\n"),
        },
      ],
      maxTokens: 350,
      structured: true,
    });
  } catch {
    return fallbackAnalysis(input, allowed);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallbackAnalysis(input, allowed);
  }
  if (!isRecord(parsed)) return fallbackAnalysis(input, allowed);
  const intent =
    parsed.intent === "inform" || parsed.intent === "collect" || parsed.intent === "clarify"
      ? parsed.intent
      : "clarify";
  const safeIntent = allowedIntents.includes(intent) ? intent : "clarify";
  const confidence =
    typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
      ? Math.max(0, Math.min(1, parsed.confidence))
      : 0;
  const sources = parseSources(parsed.sources, allowed);
  const needsSources = parsed.needsSources === true;
  if (safeIntent === "collect") {
    return { intent: "collect", confidence, needsSources: false, sources: [], fallback: false };
  }
  if (safeIntent === "clarify") {
    return { intent: "clarify", confidence, needsSources, sources, fallback: false };
  }
  if (needsSources && sources.length === 0) {
    return { intent: "clarify", confidence, needsSources, sources, fallback: false };
  }
  return {
    intent: "inform",
    confidence,
    needsSources,
    sources: needsSources ? sources : [],
    fallback: false,
    ...(deferredEligible.length > 0 && typeof parsed.explicitResourceRequest === "boolean"
      ? { explicitResourceRequest: parsed.explicitResourceRequest }
      : {}),
    ...(deferredEligible.length > 0 &&
    Array.isArray(parsed.deferredModelKeys) &&
    parsed.deferredModelKeys.every((key): key is string => typeof key === "string")
      ? { deferredModelKeys: parsed.deferredModelKeys }
      : {}),
  };
}

function fallbackAnalysis(
  input: { message: string; allowedSources: InformationSourceKey[] },
  allowed: InformationSourceKey[],
): IntentAnalysis {
  const sources = allowed.map((source) => ({ source, query: input.message }));
  return {
    intent: sources.length > 0 ? "inform" : "clarify",
    confidence: 0,
    needsSources: sources.length > 0,
    sources,
    fallback: true,
  };
}
