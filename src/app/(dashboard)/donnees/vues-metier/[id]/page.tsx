import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { BusinessViewDetail } from "@/components/business-views/BusinessViewDetail";
import { pgBusinessViewRepository } from "@/infrastructure/db/business-views/business-view-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

export default async function BusinessViewPage({ params }: Params) {
  const context = await getSessionContext();
  if (context === null || context.actor.organizationId === null) redirect("/login");
  if (!actorCan(context.actor, "project:read")) notFound();
  const { id } = await params;
  const view = await pgBusinessViewRepository(getPool()).findById(context.actor.organizationId, id);
  if (view === null) notFound();
  return (
    <section className="data-page">
      <BusinessViewDetail
        view={{
          id: view.id,
          title: view.title,
          question: view.question,
          status: view.status,
          compiledSql: view.compiledSql,
          plan: view.plan,
          testVariables: view.testVariables,
          runtimeDefaults: view.runtimeDefaults,
          parameterContractVersion: view.parameterContractVersion ?? undefined,
          explanation: (view.explanation ?? null) as never,
          visualization: (view.visualization ?? null) as never,
        }}
      />
    </section>
  );
}
