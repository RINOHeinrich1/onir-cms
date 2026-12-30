import { NextResponse } from "next/server";
import { AppError, ValidationError } from "@/application/errors";
import { exportProjectBundle } from "@/application/use-cases/project-bundle/export-project-bundle";
import { getPool } from "@/infrastructure/db/pool";
import { readProjectBundleExport } from "@/infrastructure/project-bundle/export-project-bundle";
import { requireUser } from "../../../../_lib/require-user";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site")
      throw new AppError("Requête refusée", 403);
    const current = await requireUser(request);
    let options: unknown;
    try {
      options = await request.json();
    } catch {
      throw new ValidationError("Options d'export JSON invalides");
    }
    const result = await exportProjectBundle(
      (actor, linkId, parsed) => readProjectBundleExport(getPool(), actor, linkId, parsed),
      current.actor,
      (await context.params).id,
      options,
    );
    if (result.archive !== undefined) {
      return new NextResponse(Buffer.from(result.archive), {
        status: 200,
        headers: {
          ...HEADERS,
          "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="project.onir-project"',
          ...(result.diagnostics.length > 0
            ? { "X-Onir-Export-Diagnostics": String(result.diagnostics.length) }
            : {}),
        },
      });
    }
    return new NextResponse(result.text, {
      status: 200,
      headers: {
        ...HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="project.onir-project.json"',
        ...(result.diagnostics.length > 0
          ? { "X-Onir-Export-Diagnostics": String(result.diagnostics.length) }
          : {}),
      },
    });
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500;
    return NextResponse.json({ error: "Export projet impossible" }, { status, headers: HEADERS });
  }
}
