import { NextResponse } from "next/server";
import { appUserAuthDependencies } from "@/app/api/app-auth/_lib/deps";
import { ValidationError } from "@/application/errors";
import {
  getAppUserSessionState,
  sessionTokenFromHeaders,
} from "@/application/use-cases/app-users/app-user-auth";
import { submitLinkFiche } from "@/application/use-cases/fiches-collecte/submit-link-fiche";
import { channelsForLink, isChatLinkSurface } from "@/domain/entities/chat";
import { hashLinkToken } from "@/domain/link-token";
import { pgAttachmentRepository } from "@/infrastructure/db/attachment-repository";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheEventRepository } from "@/infrastructure/db/fiche-event-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgOrganizationRepository } from "@/infrastructure/db/organization-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgWebhookEndpointRepository } from "@/infrastructure/db/webhook-endpoint-repository";
import { errorResponse } from "../../_lib/errors";
import { readJsonObject, stringField } from "../../_lib/http";

export const dynamic = "force-dynamic";

/** POST /api/chat/fiche-collection — collecte directe sans conversation (ADR-0212). */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const token = stringField(body, "token");
    if (token === undefined) return NextResponse.json({ error: "Lien manquant" }, { status: 400 });
    const rawValues = body.values;
    if (rawValues === null || typeof rawValues !== "object" || Array.isArray(rawValues)) {
      throw new ValidationError("Valeurs du formulaire manquantes");
    }
    const pool = getPool();
    const link = await pgChatLinkRepository(pool).findByTokenHash(hashLinkToken(token.trim()));
    if (link === null || !link.actif) {
      return NextResponse.json({ error: "Lien introuvable" }, { status: 404 });
    }
    const organization = await pgOrganizationRepository(pool).findById(link.organizationId);
    if (organization === null || organization.suspendedAt !== null) {
      return NextResponse.json({ error: "Lien indisponible" }, { status: 404 });
    }
    const surfaceRaw = stringField(body, "surface");
    const surface =
      surfaceRaw !== undefined && isChatLinkSurface(surfaceRaw) ? surfaceRaw : link.surface;
    const channel = channelsForLink(link)[surface];
    if (!channel.enabled) {
      return NextResponse.json({ error: "Canal indisponible" }, { status: 404 });
    }
    if (surface === "page" && channel.identificationMode === "internal") {
      return NextResponse.json({ error: "Accès interne requis" }, { status: 403 });
    }
    let appUserId: string | null = null;
    const bindingOwnership = link.collectionBinding?.ownership;
    if (channel.identificationMode === "registered" || bindingOwnership === "owner") {
      const authDeps = appUserAuthDependencies();
      const state = await getAppUserSessionState(
        authDeps,
        sessionTokenFromHeaders(request.headers),
        {
          organizationId: link.organizationId,
          linkId: link.id,
        },
      );
      if (state !== null) appUserId = state.appUser.id;
      if (channel.identificationMode === "registered" && appUserId === null) {
        return NextResponse.json({ error: "Authentification requise" }, { status: 401 });
      }
    }
    const ficheKey = stringField(body, "ficheKey");
    const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
    const attachments = rawAttachments.flatMap((entry) => {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return [];
      const attachmentId =
        typeof (entry as Record<string, unknown>).attachmentId === "string"
          ? ((entry as Record<string, unknown>).attachmentId as string).trim()
          : "";
      if (attachmentId === "") return [];
      const fieldName =
        typeof (entry as Record<string, unknown>).fieldName === "string"
          ? ((entry as Record<string, unknown>).fieldName as string).trim()
          : undefined;
      return [{ attachmentId, ...(fieldName === undefined ? {} : { fieldName }) }];
    });
    const result = await submitLinkFiche(
      {
        links: pgChatLinkRepository(pool),
        fiches: pgFicheRepository(pool),
        ficheCollectes: pgFicheCollecteRepository(pool),
        attachments: pgAttachmentRepository(pool),
        ficheEvents: {
          endpoints: pgWebhookEndpointRepository(pool),
          events: pgFicheEventRepository(pool),
        },
      },
      {
        link,
        ...(ficheKey === undefined ? {} : { ficheKey }),
        values: rawValues as Record<string, unknown>,
        attachments,
        appUserId,
      },
    );
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
