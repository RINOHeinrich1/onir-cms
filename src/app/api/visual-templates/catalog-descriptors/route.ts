import { NextResponse } from "next/server";
import { publishKnownTemplate } from "@/application/use-cases/visual-templates/project-template-catalog";
import { getPlatformPool, getPool } from "@/infrastructure/db/pool";
import {
  pgProjectTemplateCatalogReader,
  pgProjectTemplateCatalogWriter,
} from "@/infrastructure/db/project-template-catalog-repository";
import { errorResponse } from "../../_lib/errors";
import { readCatalogBody } from "../../_lib/project-template-catalog-body";
import { requireSuperAdmin } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

/** Platform-only descriptive registry, including withdrawn latest revisions. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    await requireSuperAdmin(request);
    const descriptors = await pgProjectTemplateCatalogReader(getPool()).listKnownRevisions();
    return NextResponse.json({ descriptors }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Append a curated revision; never import, install or execute a package. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireSuperAdmin(request);
    const raw = await readCatalogBody(request);
    const pool = getPlatformPool();
    try {
      const result = await publishKnownTemplate(pgProjectTemplateCatalogWriter(pool), actor, raw);
      return NextResponse.json(result, { status: 201, headers });
    } finally {
      await pool.end();
    }
  } catch (error) {
    return errorResponse(error);
  }
}
