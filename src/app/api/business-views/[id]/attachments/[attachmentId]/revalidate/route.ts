import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import {
  type BusinessViewParameterDefinition,
  diffParameterContracts,
} from "@/domain/business-views/parameter-contract";
import { validateBusinessViewParameterValue } from "@/domain/business-views/validation";
import { pgBusinessViewAttachmentRepository } from "@/infrastructure/db/business-views/business-view-attachment-repository";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; attachmentId: string }> };
function definitionsOf(plan: unknown): BusinessViewParameterDefinition[] {
  if (plan === null || typeof plan !== "object") return [];
  const env = plan as Record<string, unknown>;
  const body =
    env.plan !== null && typeof env.plan === "object" ? (env.plan as Record<string, unknown>) : env;
  return Array.isArray(body.parameters)
    ? (body.parameters as BusinessViewParameterDefinition[])
    : [];
}
function outputColumns(plan: unknown): string[] {
  if (plan === null || typeof plan !== "object") return [];
  const env = plan as Record<string, unknown>;
  const body =
    env.plan !== null && typeof env.plan === "object" ? (env.plan as Record<string, unknown>) : env;
  const items = [
    ...(Array.isArray(body.select) ? body.select : []),
    ...(Array.isArray(body.metrics) ? body.metrics : []),
  ] as { alias?: string }[];
  return items.map((item) => item.alias).filter((v): v is string => typeof v === "string");
}

export async function POST(request: Request, context: Ctx): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id, attachmentId } = await context.params;
    const pool = getPool();
    const attachments = pgBusinessViewAttachmentRepository(pool);
    const attachment = (await attachments.listForView(actor.organizationId, id)).find(
      (a) => a.id === attachmentId,
    );
    if (attachment === undefined)
      return NextResponse.json({ error: "Attachement introuvable" }, { status: 404 });
    const views = pgBusinessViewRepository(pool);
    const view = await views.findById(actor.organizationId, id);
    if (view === null)
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    const currentDefs = definitionsOf(view.plan);
    const snapshots = views.listParameterContractVersions
      ? await views.listParameterContractVersions(actor.organizationId, id)
      : [];
    const previous = snapshots.find((s) => s.version === attachment.validatedContractVersion);
    if (
      !previous ||
      previous.contractHash !== attachment.validatedContractHash ||
      previous.semanticHash !== attachment.validatedSemanticHash
    ) {
      return NextResponse.json(
        { error: "Version validée absente ou incohérente." },
        { status: 409 },
      );
    }
    const prevDefs =
      previous !== undefined && previous.contract !== null && typeof previous.contract === "object"
        ? (((previous.contract as Record<string, unknown>)
            .definitions as BusinessViewParameterDefinition[]) ?? [])
        : currentDefs;
    const prevDefaults =
      previous !== undefined && previous.contract !== null && typeof previous.contract === "object"
        ? (((previous.contract as Record<string, unknown>).runtimeDefaults as Record<
            string,
            unknown
          >) ?? {})
        : {};
    const diff = diffParameterContracts(
      prevDefs,
      currentDefs,
      prevDefaults,
      view.runtimeDefaults ?? {},
    );
    const errors: string[] = [];
    const columns = new Set(outputColumns(view.plan));
    const exposed = attachment.exposedColumns ?? [];
    if (exposed.length === 0) errors.push("Aucune colonne exposée.");
    for (const column of exposed)
      if (!columns.has(column))
        errors.push(`Colonne exposée absente du contrat courant : ${column}`);
    const defsByName = new Map(currentDefs.map((d) => [d.name, d]));
    for (const binding of attachment.parameterBindings ?? []) {
      const def = defsByName.get(binding.parameter);
      if (def === undefined) {
        errors.push(`Paramètre absent du contrat courant : ${binding.parameter}`);
        continue;
      }
      const allowed = def.allowedSources ?? ["runtime"];
      if (!allowed.includes(binding.source as never))
        errors.push(`Source non autorisée pour ${binding.parameter} : ${binding.source}`);
    }
    for (const [name, value] of Object.entries(attachment.runtimeDefaults ?? {})) {
      const def = defsByName.get(name);
      if (def === undefined) {
        errors.push(`Valeur par défaut sur paramètre inconnu : ${name}`);
        continue;
      }
      const sources = def.allowedSources ?? ["runtime"];
      if (sources.includes("system") || sources.includes("actor"))
        errors.push(`Valeur par défaut interdite pour ${name}`);
      else if (!validateBusinessViewParameterValue(def, value))
        errors.push(`Valeur par défaut invalide pour ${name}`);
    }
    if (diff.status === "incompatible")
      errors.push("Le nouveau contrat est incompatible avec cet attachement.");
    if (errors.length > 0 || diff.status === "incompatible") {
      return NextResponse.json(
        {
          error: "Revalidation impossible : configuration incompatible avec le contrat courant.",
          errors,
          compatibility: diff.status,
          changes: diff.changes,
        },
        { status: 409 },
      );
    }
    const updated = await attachments.upsert({
      id: attachment.id,
      organizationId: actor.organizationId,
      businessViewId: id,
      chatLinkId: attachment.chatLinkId,
      enabled: attachment.enabled,
      surfaces: attachment.surfaces,
      parameterBindings: attachment.parameterBindings,
      runtimeDefaults: attachment.runtimeDefaults,
      exposedColumns: exposed,
      cacheTtlSeconds: attachment.cacheTtlSeconds,
      validatedContractVersion: view.parameterContractVersion ?? 1,
      validatedContractHash: view.parameterContractHash ?? "",
      validatedSemanticHash: view.parameterSemanticHash ?? "",
      createdBy: actor.id,
    });
    await tenantQuery(
      pool,
      actor.organizationId,
      `INSERT INTO runtime_business_view_audits
         (organization_id, attachment_id, business_view_id, chat_link_id, event_type,
          contract_version, contract_hash, created_by)
       VALUES ($1,$2,$3,$4,'revalidated',$5,$6,$7)`,
      [
        actor.organizationId,
        updated.id,
        id,
        updated.chatLinkId,
        updated.validatedContractVersion,
        updated.validatedContractHash,
        actor.id,
      ],
    );
    return NextResponse.json({
      attachment: updated,
      compatibility: diff.status,
      changes: diff.changes,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
