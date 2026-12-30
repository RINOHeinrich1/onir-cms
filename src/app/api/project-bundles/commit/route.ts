import { NextResponse } from "next/server";
import { AppError, ForbiddenError } from "@/application/errors";
import { getPool } from "@/infrastructure/db/pool";
import { commitFinalProjectPlan } from "@/infrastructure/project-bundle/commit-final-plan";
import { requireUser } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: Request): Promise<NextResponse> {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new ForbiddenError();
    const current = await requireUser(request);
    const body = (await request.json()) as unknown;
    const result = await commitFinalProjectPlan(getPool(), current.actor, current.session, body, {
      route: "bundle_import",
    });
    return NextResponse.json(result, { status: result.replayed ? 200 : 201, headers: HEADERS });
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500;
    return NextResponse.json(
      { error: "Enveloppe d'importation projet invalide" },
      { status, headers: HEADERS },
    );
  }
}
