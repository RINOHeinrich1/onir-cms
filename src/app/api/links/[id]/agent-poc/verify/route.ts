import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { addTokenUsage, emptyTokenUsage } from "@/application/use-cases/ai/token-usage";
import { callStructuredAi } from "@/application/use-cases/chatbots/structured-ai-call";
import { disambiguatePreviewEvidence } from "@/application/use-cases/preview-evidence/disambiguate-preview-evidence";
import { changesTouchScope } from "@/application/use-cases/visual-templates/agent-poc/value-diff";
import { scopeWasTouched } from "@/application/use-cases/visual-templates/agent-poc/verification-scope";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { getPool } from "@/infrastructure/db/pool";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

type RouteContext = { params: Promise<{ id: string }> };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    await context.params;
    const body = await readJsonObject(request);
    if (body === null) throw new ValidationError("Requête invalide");
    const goal = text(body.goal);
    if (goal === "") throw new ValidationError("Objectif requis");
    const observation =
      body.observation !== null && typeof body.observation === "object"
        ? (body.observation as Record<string, unknown>)
        : {};
    const execution =
      body.execution !== null && typeof body.execution === "object"
        ? (body.execution as Record<string, unknown>)
        : {};
    const verificationContext =
      body.context !== null && typeof body.context === "object" && !Array.isArray(body.context)
        ? (body.context as Record<string, unknown>)
        : null;
    const changes = Array.isArray(verificationContext?.changes)
      ? verificationContext.changes.filter(
          (entry): entry is { path: string; before: unknown; after: unknown } =>
            entry !== null && typeof entry === "object" && typeof entry.path === "string",
        )
      : null;
    if (changes !== null && changes.length === 0) {
      return NextResponse.json({
        satisfied: false,
        reason: "Aucune valeur du template n’a changé.",
        missing: "Le diff des valeurs est vide.",
      });
    }
    const client = await pgAiClientFactory(getPool()).forTarget(
      {
        organizationId: organizationOf(actor),
        aiProviderId: null,
        aiModel: null,
      },
      "assistant",
    );
    let usage = emptyTokenUsage();
    let renderEvidence =
      verificationContext?.renderEvidence !== null &&
      typeof verificationContext?.renderEvidence === "object" &&
      !Array.isArray(verificationContext.renderEvidence)
        ? (verificationContext.renderEvidence as Record<string, unknown>)
        : null;
    if (renderEvidence?.confidence === "ambiguous") {
      const candidates = Array.isArray(renderEvidence.candidates)
        ? renderEvidence.candidates
            .filter(
              (entry): entry is Record<string, unknown> =>
                entry !== null && typeof entry === "object" && !Array.isArray(entry),
            )
            .map((entry) => ({
              path: typeof entry.path === "string" ? entry.path : "",
              tag: typeof entry.tag === "string" ? entry.tag : "",
              id: typeof entry.id === "string" ? entry.id : null,
              text: typeof entry.text === "string" ? entry.text : "",
              attributes:
                entry.attributes !== null &&
                typeof entry.attributes === "object" &&
                !Array.isArray(entry.attributes)
                  ? (entry.attributes as Record<string, string>)
                  : {},
              styles:
                entry.styles !== null &&
                typeof entry.styles === "object" &&
                !Array.isArray(entry.styles)
                  ? (entry.styles as Record<string, string>)
                  : {},
              parentPath: typeof entry.parentPath === "string" ? entry.parentPath : null,
              score: typeof entry.score === "number" ? entry.score : 0,
              reasons: Array.isArray(entry.reasons)
                ? entry.reasons.filter((reason): reason is string => typeof reason === "string")
                : [],
            }))
            .filter((entry) => entry.path !== "")
        : [];
      try {
        const choice = await disambiguatePreviewEvidence(client, {
          goal,
          candidates,
          onUsage: (entry) => {
            usage = addTokenUsage(usage, entry);
          },
        });
        if (choice.candidatePath === null) {
          return NextResponse.json({
            satisfied: false,
            reason: "Preuves DOM ambiguës : aucun candidat retenu.",
            missing: choice.reason || "Choisis l’élément cible ou précise la modification.",
          });
        }
        renderEvidence = {
          ...renderEvidence,
          chosenCandidate: choice.candidatePath,
          disambiguationReason: choice.reason,
        };
      } catch {
        return NextResponse.json({
          satisfied: false,
          reason: "Preuves DOM ambiguës : désambiguïsation indisponible.",
          missing: "Choisis l’élément cible ou précise la modification.",
        });
      }
    }
    const scope =
      verificationContext?.scope !== null &&
      typeof verificationContext?.scope === "object" &&
      !Array.isArray(verificationContext.scope)
        ? (verificationContext.scope as Record<string, unknown>)
        : null;
    const targetTouched =
      changes === null
        ? scopeWasTouched(verificationContext)
        : changesTouchScope(
            changes,
            scope === null
              ? undefined
              : {
                  ...(Array.isArray(scope.paths)
                    ? {
                        paths: scope.paths.filter(
                          (entry): entry is string => typeof entry === "string",
                        ),
                      }
                    : {}),
                  ...(Array.isArray(scope.collections)
                    ? {
                        collections: scope.collections.filter(
                          (entry): entry is string => typeof entry === "string",
                        ),
                      }
                    : {}),
                },
          );
    if (targetTouched === false) {
      return NextResponse.json({
        satisfied: false,
        reason: "La cible de l’objectif n’a pas été modifiée.",
        missing: "Le diff ne touche aucune collection ou aucun chemin du scope déclaré.",
      });
    }
    const verificationContextForModel =
      renderEvidence === null ? verificationContext : { ...verificationContext, renderEvidence };
    const source = await callStructuredAi(client, {
      system: [
        "Tu vérifies si une observation d’aperçu satisfait l’objectif utilisateur.",
        "Tu réponds uniquement en JSON valide.",
        'Format : {"satisfied":true|false,"reason":"...","missing":"..."}',
        "Ne suppose pas qu’une modification est réussie si le texte ou le lien attendu n’est pas visible.",
        "Les postconditions de l’exécution (execution.verification) font foi pour les objets qui ne sont pas visibles sur la page courante.",
        "Une page créée, son texte et son entrée de menu peuvent donc être validés même si l’aperçu reste sur une autre page.",
        "Une opération unset réussie vide la référence (actionId/styleId devient absent ou null). Ne pas exiger une suppression du bloc ni une valeur null différente.",
      ].join("\n"),
      user: [
        `Objectif : ${goal}`,
        `Observation : ${JSON.stringify(observation).slice(0, 12000)}`,
        `Exécution : ${JSON.stringify(execution).slice(0, 12000)}`,
        `Contexte de vérification : ${JSON.stringify(verificationContextForModel).slice(0, 32000)}`,
      ].join("\n\n"),
      onUsage: (entry) => {
        usage = addTokenUsage(usage, entry);
      },
    });
    return NextResponse.json({
      satisfied: source.satisfied === true,
      reason: text(source.reason),
      missing: text(source.missing),
      usage,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
