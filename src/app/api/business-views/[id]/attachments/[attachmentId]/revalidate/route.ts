import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { requireRole } from "@/app/api/_lib/require-user";
import {
  type BusinessViewParameterDefinition,
  diffParameterContracts,
} from "@/domain/business-views/parameter-contract";
import {
  businessViewOutputColumns,
  validateAttachmentConfiguration,
} from "@/domain/business-views/runtime-attachment";
import {
  insertRevalidationAuditInTransaction,
  lockAttachmentForViewInTransaction,
  updateAttachmentValidationInTransaction,
} from "@/infrastructure/db/business-views/business-view-attachment-repository";
import {
  listParameterContractVersionsInTransaction,
  lockBusinessViewForRevalidationInTransaction,
} from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; attachmentId: string }> };
function definitionsOf(plan: unknown): BusinessViewParameterDefinition[] {
  if (plan === null || typeof plan !== "object" || Array.isArray(plan)) return [];
  const env = plan as Record<string, unknown>;
  const body =
    env.plan !== null && typeof env.plan === "object" && !Array.isArray(env.plan)
      ? (env.plan as Record<string, unknown>)
      : env;
  return Array.isArray(body.parameters)
    ? (body.parameters as BusinessViewParameterDefinition[])
    : [];
}

export async function POST(request: Request, context: Ctx): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Introuvable" }, { status: 404 });
    const { id, attachmentId } = await context.params;
    const organizationId = actor.organizationId;
    const outcome = await withTenantTransaction(getPool(), organizationId, async (client) => {
      const view = await lockBusinessViewForRevalidationInTransaction(client, organizationId, id);
      if (view === null) return { kind: "view_not_found" as const };
      const attachment = await lockAttachmentForViewInTransaction(
        client,
        organizationId,
        id,
        attachmentId,
      );
      if (attachment === null) return { kind: "attachment_not_found" as const };
      const snapshots = await listParameterContractVersionsInTransaction(
        client,
        organizationId,
        id,
      );
      const previous = snapshots.find((s) => s.version === attachment.validatedContractVersion);
      if (
        previous === undefined ||
        previous.contractHash !== attachment.validatedContractHash ||
        previous.semanticHash !== attachment.validatedSemanticHash
      ) {
        return { kind: "inconsistent_snapshot" as const };
      }
      const currentDefs = definitionsOf(view.plan);
      const prevDefs =
        previous.contract !== null && typeof previous.contract === "object"
          ? (((previous.contract as Record<string, unknown>)
              .definitions as BusinessViewParameterDefinition[]) ?? [])
          : currentDefs;
      const prevDefaults =
        previous.contract !== null && typeof previous.contract === "object"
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
      const errors = validateAttachmentConfiguration({
        definitions: currentDefs,
        viewColumns: businessViewOutputColumns(view.plan),
        surfaces: attachment.surfaces,
        runtimeDefaults: attachment.runtimeDefaults,
        exposedColumns: attachment.exposedColumns,
        parameterBindings: attachment.parameterBindings,
        cacheTtlSeconds: attachment.cacheTtlSeconds,
      });
      if (diff.status === "incompatible")
        errors.push("Le nouveau contrat est incompatible avec cet attachement.");
      if (errors.length > 0 || diff.status === "incompatible") {
        return {
          kind: "incompatible" as const,
          errors,
          compatibility: diff.status,
          changes: diff.changes,
        };
      }
      const updated = await updateAttachmentValidationInTransaction(client, {
        organizationId,
        id: attachment.id,
        validatedContractVersion: view.parameterContractVersion ?? 1,
        validatedContractHash: view.parameterContractHash ?? "",
        validatedSemanticHash: view.parameterSemanticHash ?? "",
      });
      if (updated === null) throw new Error("Mise à jour de l’attachement impossible");
      await insertRevalidationAuditInTransaction(client, {
        organizationId,
        attachmentId: updated.id,
        businessViewId: id,
        chatLinkId: updated.chatLinkId,
        contractVersion: updated.validatedContractVersion,
        contractHash: updated.validatedContractHash,
        createdBy: actor.id,
      });
      return { kind: "ok" as const, updated, diff };
    });
    if (outcome.kind === "view_not_found")
      return NextResponse.json({ error: "Vue métier introuvable" }, { status: 404 });
    if (outcome.kind === "attachment_not_found")
      return NextResponse.json({ error: "Attachement introuvable" }, { status: 404 });
    if (outcome.kind === "inconsistent_snapshot")
      return NextResponse.json(
        { error: "Version validée absente ou incohérente." },
        { status: 409 },
      );
    if (outcome.kind === "incompatible") {
      return NextResponse.json(
        {
          error: "Revalidation impossible : configuration incompatible avec le contrat courant.",
          errors: outcome.errors,
          compatibility: outcome.compatibility,
          changes: outcome.changes,
        },
        { status: 409 },
      );
    }
    return NextResponse.json({
      attachment: outcome.updated,
      compatibility: outcome.diff.status,
      changes: outcome.diff.changes,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
