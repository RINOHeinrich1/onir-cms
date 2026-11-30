import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { errorResponse } from "@/app/api/_lib/errors";
import { readJsonObject } from "@/app/api/_lib/http";
import { requireRole } from "@/app/api/_lib/require-user";
import { organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { MissionLease } from "@/application/use-cases/visual-templates/agent-poc/agent-session";
import { getPool } from "@/infrastructure/db/pool";
import { pgTemplateEditSessionRepository } from "@/infrastructure/db/template-edit-session-repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function leaseOf(value: unknown): MissionLease | null {
  const lease = record(value);
  if (lease === null) return null;
  return typeof lease.leaseId === "string" &&
    typeof lease.ownerId === "string" &&
    typeof lease.acquiredAt === "string" &&
    typeof lease.expiresAt === "string"
    ? {
        leaseId: lease.leaseId,
        ownerId: lease.ownerId,
        acquiredAt: lease.acquiredAt,
        expiresAt: lease.expiresAt,
      }
    : null;
}

function activeLease(lease: MissionLease | null, now: number): MissionLease | null {
  return lease !== null && Date.parse(lease.expiresAt) > now ? lease : null;
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:update");
    const { id } = await context.params;
    const body = (await readJsonObject(request)) ?? {};
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    const ownerId = typeof body.ownerId === "string" ? body.ownerId : "";
    const leaseId = typeof body.leaseId === "string" ? body.leaseId : "";
    const action = typeof body.action === "string" ? body.action : "";
    if (
      sessionId === "" ||
      ownerId === "" ||
      !["acquire", "renew", "release", "check"].includes(action) ||
      (action !== "acquire" && leaseId === "")
    ) {
      throw new ValidationError("Demande de lease invalide");
    }
    const pool = getPool();
    const sessions = pgTemplateEditSessionRepository(pool);
    const organizationId = organizationOf(actor);
    const session = await sessions.find(organizationId, id, sessionId);
    if (session === null) throw new ValidationError("Session introuvable");
    const current = record(session.state.agentPoc) ?? {};
    const currentLease = leaseOf(current.lease);
    const now = Date.now();
    const currentActive = activeLease(currentLease, now);

    if (action === "check") {
      const held =
        currentActive !== null &&
        currentActive.ownerId === ownerId &&
        currentActive.leaseId === leaseId;
      return NextResponse.json({ held, lease: currentActive });
    }

    if (action === "acquire" && currentActive !== null) {
      return NextResponse.json(
        { error: "mission_lease_conflict", lease: currentActive },
        { status: 409 },
      );
    }

    if (
      (action === "renew" || action === "release") &&
      (currentActive === null ||
        currentActive.ownerId !== ownerId ||
        currentActive.leaseId !== leaseId)
    ) {
      return NextResponse.json(
        { error: "mission_lease_lost", lease: currentActive },
        { status: 409 },
      );
    }

    const expectedVersion = typeof current.stateVersion === "number" ? current.stateVersion : 0;
    const ttlMs =
      typeof body.ttlMs === "number" && body.ttlMs > 0 ? Math.min(body.ttlMs, 3_600_000) : 90_000;
    const nextLease: MissionLease | undefined =
      action === "release"
        ? undefined
        : {
            leaseId:
              action === "renew" && currentLease !== null ? currentLease.leaseId : randomUUID(),
            ownerId,
            acquiredAt:
              action === "renew" && currentLease !== null
                ? currentLease.acquiredAt
                : new Date(now).toISOString(),
            expiresAt: new Date(now + ttlMs).toISOString(),
          };
    const nextAgentPoc = {
      ...current,
      ...(nextLease === undefined ? {} : { lease: nextLease }),
      stateVersion: expectedVersion + 1,
    };
    if (nextLease === undefined) {
      const { lease: _lease, ...withoutLease } = nextAgentPoc;
      const saved = await sessions.saveIfVersion(organizationId, id, sessionId, expectedVersion, {
        ...session.state,
        agentPoc: withoutLease,
      });
      if (saved === null) {
        return NextResponse.json({ error: "state_version_conflict" }, { status: 409 });
      }
      return NextResponse.json({ lease: null, stateVersion: expectedVersion + 1 });
    }
    const saved = await sessions.saveIfVersion(organizationId, id, sessionId, expectedVersion, {
      ...session.state,
      agentPoc: nextAgentPoc,
    });
    if (saved === null) {
      return NextResponse.json({ error: "state_version_conflict" }, { status: 409 });
    }
    return NextResponse.json({ lease: nextLease, stateVersion: expectedVersion + 1 });
  } catch (error) {
    return errorResponse(error);
  }
}
