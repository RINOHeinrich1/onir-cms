import { NextResponse } from "next/server";
import { searchV2PilotEnabled } from "@/application/use-cases/chat/search-v2-turn";
import { previewProjectResolution } from "@/application/use-cases/project-bundle/preview-resolution";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectBindingPreviewReader } from "@/infrastructure/db/project-binding-preview-reader";
import { pgProjectOperationalPreviewReader } from "@/infrastructure/db/project-operational-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { errorResponse } from "../../_lib/errors";
import { readProjectBundleBody } from "../../_lib/project-bundle-body";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

/** UI05-C1: inspect a portable ProjectBundle, no provisioner or AI. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "links:create");
    const text = await readProjectBundleBody(request);
    const result = await previewProjectResolution(
      {
        parse: parseProjectBundle,
        chatViewsEnabled: process.env.ONIR_BUSINESS_VIEW_CHAT === "true",
        customFileExtensions: process.env.ONIR_CUSTOM_FILE_EXTENSIONS ?? "",
        ownershipEnabled: process.env.ONIR_FICHE_OWNERSHIP === "true",
        searchPilotEnabled: (org) =>
          searchV2PilotEnabled(
            org,
            process.env.ONIR_SEARCH_V2_ENABLED,
            process.env.ONIR_SEARCH_V2_ORGANIZATIONS,
          ),
        snapshot: (org, read) =>
          withBundleReadSnapshot(getPool(), org, (db) =>
            read({
              catalogue: pgProjectTemplateCatalogReader(db),
              access: pgProjectAccessPreviewReader(db),
              bindings: pgProjectBindingPreviewReader(db),
              operational: pgProjectOperationalPreviewReader(db),
              models: pgFicheCollecteRepository(db, { bypassCache: true }),
            }),
          ),
      },
      actor,
      text,
    );
    return NextResponse.json(result, { status: result.ok ? 200 : 400, headers });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
