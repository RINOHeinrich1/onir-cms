import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import {
  migrateAgentPocState,
  promoteCompletedMission,
} from "@/application/use-cases/visual-templates/agent-poc/agent-conversation";
import { reconcileConversationTemplate } from "@/application/use-cases/visual-templates/agent-poc/reconcile-conversation-template";
import {
  startTemplateEditSession,
  type TemplateEditSessionContext,
} from "@/application/use-cases/visual-templates/template-edit-session";
import type { TemplateEditSession } from "@/domain/template-edit-session";
import { pgAiClientFactory } from "@/infrastructure/ai/ai-client-factory";
import { getPool } from "@/infrastructure/db/pool";
import { pgTemplateEditAuditRepository } from "@/infrastructure/db/template-edit-audit-repository";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";
import {
  loadTemplateEditContext,
  paramsFrom,
  surfaceFrom,
  templateSkillLoaderFor,
} from "../../ai-edit/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

async function reconcileSession(
  sessions: ReturnType<typeof pgTemplateEditSessionRepository>,
  organizationId: string,
  linkId: string,
  session: TemplateEditSession,
  loaded: TemplateEditSessionContext,
): Promise<TemplateEditSession> {
  const state = migrateAgentPocState(session.state.agentPoc);
  if (state === null) return session;
  const reconciled = reconcileConversationTemplate(state, {
    schema: loaded.schema,
    editor: loaded.editor,
  });
  if (!reconciled.reconciled) return session;
  const saved = await sessions.save(organizationId, linkId, session.id, {
    ...session.state,
    agentPoc: reconciled.state,
  });
  return saved ?? session;
}

/** POST /api/links/[id]/agent-poc/session — reprend ou crée la mission. */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const body = (await readJsonObject(request)) ?? {};
    const pool = getPool();
    const loaded = await loadTemplateEditContext(pool, actor, id, surfaceFrom(body.surface));
    const workingParams = paramsFrom(body.params, loaded.workingParams, loaded);
    const sessions = pgTemplateEditSessionRepository(pool);
    const requestedSessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (requestedSessionId !== "") {
      let session = await sessions.find(organizationOf(actor), id, requestedSessionId);
      if (session === null) throw new ValidationError("Conversation introuvable");
      if (session.status === "archived") {
        if (body.resume !== true) throw new ValidationError("Reprise explicite requise");
        const active = await sessions.findActive(
          organizationOf(actor),
          id,
          loaded.surface,
          actor.id,
        );
        if (active !== null && active.id !== session.id) {
          await sessions.archive(organizationOf(actor), id, active.id);
        }
        await sessions.reopen(organizationOf(actor), id, session.id);
        session = await sessions.find(organizationOf(actor), id, session.id);
        if (session === null) throw new ValidationError("Conversation introuvable");
      }
      session = await reconcileSession(sessions, organizationOf(actor), id, session, loaded);
      return NextResponse.json({ session });
    }
    if (body.new === true) {
      const active = await sessions.findActive(organizationOf(actor), id, loaded.surface, actor.id);
      if (active !== null) await sessions.archive(organizationOf(actor), id, active.id);
    }
    let session = await startTemplateEditSession(
      {
        sessions,
        aiFactory: pgAiClientFactory(pool),
        audit: pgTemplateEditAuditRepository(pool),
        skillLoader: templateSkillLoaderFor(pool),
      },
      actor,
      { ...loaded, workingParams },
    );
    const stored = session.state.agentPoc;
    const storedRecord =
      stored !== null && typeof stored === "object" && !Array.isArray(stored)
        ? (stored as Record<string, unknown>)
        : null;
    if (storedRecord !== null && storedRecord.version !== 2) {
      const migrated = migrateAgentPocState(storedRecord);
      if (migrated !== null) {
        const saved = await sessions.save(organizationOf(actor), id, session.id, {
          ...session.state,
          agentPoc: migrated,
        });
        if (saved !== null) session = saved;
      }
    }
    session = await reconcileSession(sessions, organizationOf(actor), id, session, loaded);
    return NextResponse.json({ session });
  } catch (error) {
    return errorResponse(error);
  }
}

/** PATCH /api/links/[id]/agent-poc/session — persiste l’état de mission. */
export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const body = (await readJsonObject(request)) ?? {};
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (sessionId === "") throw new ValidationError("sessionId requis");
    const pool = getPool();
    const sessions = pgTemplateEditSessionRepository(pool);
    const organizationId = organizationOf(actor);
    const session = await sessions.find(organizationId, id, sessionId);
    if (session === null) throw new ValidationError("Session introuvable");
    const expectedVersion =
      typeof body.expectedVersion === "number" && Number.isFinite(body.expectedVersion)
        ? body.expectedVersion
        : 0;
    const incoming = migrateAgentPocState(body.agentPoc);
    if (incoming === null) throw new ValidationError("État de conversation invalide");
    const nextAgentPoc = {
      ...promoteCompletedMission(incoming),
      stateVersion: expectedVersion + 1,
    };
    const saved = await sessions.saveIfVersion(organizationId, id, sessionId, expectedVersion, {
      ...session.state,
      agentPoc: nextAgentPoc,
    });
    if (saved === null) {
      return NextResponse.json(
        { error: "state_version_conflict", message: "État de mission obsolète." },
        { status: 409 },
      );
    }
    return NextResponse.json({ session: saved });
  } catch (error) {
    return errorResponse(error);
  }
}
