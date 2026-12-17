import { NextResponse } from "next/server";
import {
  createClassificationClass,
  listClassificationClasses,
} from "@/application/use-cases/classification/manage-classification";
import { pgClassificationRepository } from "@/infrastructure/db/classification-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../_lib/errors";
import { readJsonObject } from "../_lib/http";
import { requireRole } from "../_lib/require-user";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:read");
    if (actor.organizationId === null) return NextResponse.json({ classes: [] });
    const classes = await listClassificationClasses(
      { classes: pgClassificationRepository(getPool()) },
      actor.organizationId,
    );
    return NextResponse.json({ classes });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    if (actor.organizationId === null)
      return NextResponse.json({ error: "Organisation requise" }, { status: 400 });
    const body = await readJsonObject(request);
    if (body === null) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    const created = await createClassificationClass(
      { classes: pgClassificationRepository(getPool()) },
      actor.organizationId,
      body,
    );
    return NextResponse.json({ classe: created }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
