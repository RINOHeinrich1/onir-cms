import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { assertCan, organizationOf } from "@/application/actor";
import { AppError, ForbiddenError } from "@/application/errors";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { getPool } from "@/infrastructure/db/pool";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { requireUser } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const initial = await requireUser(request);
    const { actor } = initial;
    const org = organizationOf(actor);
    assertCan(actor, "visualtemplates:list");
    assertCan(actor, "visualtemplates:read");
    const repo = pgVisualTemplateRepository(getPool());
    const templates = await repo.listForOrganization(org);
    const catalog = [];
    const included = new Set<string>();
    for (const t of templates) {
      if (
        t.disabledAt !== null ||
        (t.ownerOrganizationId !== null && t.ownerOrganizationId !== org)
      )
        continue;
      if (!(await repo.findAssignedById(org, t.id))) continue;
      for (const candidate of await repo.listVersions(t.id)) {
        const v = await repo.findVersionForOrganization(org, t.id, candidate.version);
        if (
          !v ||
          v.disabledAt !== null ||
          v.healthStatus === "error" ||
          v.manifest.id !== t.key ||
          v.manifest.version !== v.version
        )
          continue;
        included.add(t.id);
        catalog.push({
          publisherId: v.manifest.publisher.id,
          key: t.key,
          version: v.version,
          manifestSha256: createHash("sha256")
            .update(canonicalBundleJson(v.manifest))
            .digest("hex"),
          manifest: v.manifest,
        });
      }
    }
    const fresh = await requireUser(request);
    if (
      fresh.session.id !== initial.session.id ||
      fresh.actor.id !== actor.id ||
      fresh.actor.organizationId !== org ||
      fresh.actor.role !== actor.role ||
      fresh.actor.isSuperAdmin !== actor.isSuperAdmin
    )
      throw new ForbiddenError();
    assertCan(fresh.actor, "visualtemplates:list");
    assertCan(fresh.actor, "visualtemplates:read");
    for (const id of included)
      if (!(await repo.findAssignedById(org, id))) throw new ForbiddenError();
    return NextResponse.json({ templates: catalog }, { headers });
  } catch (error) {
    return NextResponse.json(
      { error: "Catalogue indisponible" },
      { status: error instanceof AppError ? error.status : 500, headers },
    );
  }
}
