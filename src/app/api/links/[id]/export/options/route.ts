import { NextResponse } from "next/server";
import { actorCan, organizationOf } from "@/application/actor";
import { exportConfigurationGraph } from "@/application/use-cases/chatbot-bundle/export-configuration-graph";
import { ficheResourceForField } from "@/domain/fiche-resource";
import {
  pgChatLinkRepository,
  readChatLinkForBundle,
} from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { getPool } from "@/infrastructure/db/pool";
import { requireUser } from "../../../../_lib/require-user";

export const dynamic = "force-dynamic";

function labelFor(
  data: Record<string, unknown>,
  fields: readonly { name: string; label?: string; type: string }[],
): string {
  const preferred = ["titre", "nom", "question", "label", "email", "genre", "categorie"];
  const values: string[] = [];
  const ordered = [
    ...fields.filter((f) => preferred.includes(f.name)),
    ...fields.filter((f) => !preferred.includes(f.name)),
  ];
  for (const field of ordered) {
    if (["image", "file", "fiche", "tableau_de_fiches"].includes(field.type)) continue;
    const value = data[field.name];
    if (typeof value === "string" && value.trim() !== "") values.push(value.trim());
    if (values.length >= 3) break;
  }
  const text = values.join(" · ");
  if (text === "") return "Fiche sans titre";
  return text.length > 90 ? `${text.slice(0, 87)}…` : text;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { actor } = await requireUser(request);
    const org = organizationOf(actor);
    if (!actorCan(actor, "links:export") || !actorCan(actor, "fiches_collecte:read")) {
      return NextResponse.json({ error: "Export non autorisé" }, { status: 403 });
    }
    const { id } = await context.params;
    const pool = getPool();
    const link = await readChatLinkForBundle(pool, org, id);
    if (link === null) return NextResponse.json({ error: "Chatbot introuvable" }, { status: 404 });
    const config = await pgChatbotConfigRepository(pool, { bypassCache: true }).currentForLink(
      org,
      link.id,
    );
    if (config === null) return NextResponse.json({ models: [] });
    const graph = await exportConfigurationGraph(
      pgFicheCollecteRepository(pool, { bypassCache: true }),
      actor,
      link.id,
      config,
    );
    const modelsRepo = pgFicheCollecteRepository(pool);
    const fiches = await pgFicheRepository(pool).list(org, "toutes");
    const models: {
      id: string;
      key: string;
      label: string;
      records: { id: string; label: string }[];
    }[] = [];
    for (const ref of graph.models.map((m) => m.ref)) {
      const model = await modelsRepo.findByKey(org, ref);
      if (model === null) continue;
      const records = fiches
        .filter((row) => {
          if (row.ficheCollecteId !== model.id || row.archivee) return false;
          if (
            row.conversationId !== null ||
            row.prospectId !== null ||
            row.configId != null ||
            row.conversationFicheInstanceId != null ||
            row.ficheInstanceKey != null ||
            row.legacyId != null ||
            row.legacyKind != null
          )
            return false;
          const global =
            row.scopeMode === "global" ||
            (row.scopeMode === "inherit" && (model.scopeMode ?? "global") === "global");
          const local =
            (row.scopeMode === "restricted" && row.chatLinkIds?.includes(link.id) === true) ||
            (row.scopeMode === "inherit" && model.chatLinkIds?.includes(link.id) === true);
          return global || local;
        })
        .map((row) => {
          const fields = row.definition?.fields ?? model.fields;
          const requiresAssets = fields.some((field) => {
            if (field.type !== "image" && field.type !== "file") return false;
            const raw = row.data[field.name];
            const values = Array.isArray(raw) ? raw : [raw];
            return values.some(
              (value) =>
                typeof value === "string" &&
                value.trim() !== "" &&
                !/^https?:\/\//i.test(value.trim()) &&
                ficheResourceForField(value, org, field.type) !== null,
            );
          });
          return {
            id: row.id,
            label: labelFor(row.data, fields),
            requiresAssets,
          };
        });
      if (records.length === 0) continue;
      models.push({ id: model.id, key: model.key, label: model.label, records });
    }
    return NextResponse.json({ models });
  } catch (error) {
    const status =
      typeof error === "object" && error !== null && "status" in error
        ? Number((error as { status: unknown }).status)
        : 500;
    return NextResponse.json(
      { error: status === 403 ? "Export non autorisé" : "Options d’export indisponibles" },
      { status: Number.isInteger(status) ? status : 500 },
    );
  }
}
