import { exportDashboardAiUsage } from "@/application/use-cases/ai/export-dashboard-ai-usage";
import { getDashboardAiUsage } from "@/application/use-cases/ai/get-dashboard-ai-usage";
import { pgOrganizationAiQuotaRepository } from "@/infrastructure/db/organization-ai-quota-repository";
import { getPool } from "@/infrastructure/db/pool";
import { errorResponse } from "../../_lib/errors";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

/** Export CSV de l'organisation active uniquement, même permission que le dashboard. */
export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireRole(request, "dashboard:view");
    const usage = await getDashboardAiUsage(
      { quotas: pgOrganizationAiQuotaRepository(getPool()) },
      actor,
    );
    return new Response(exportDashboardAiUsage(usage), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="consommation-ia.csv"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
