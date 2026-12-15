import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import {
  listProspectLinkLabels,
  listProspects,
} from "@/application/use-cases/prospects/list-prospects";
import { ProspectsTable } from "@/components/prospects/ProspectsTable";
import { parseProspectOriginFilters, prospectOriginFiltersValue } from "@/domain/entities/prospect";
import { getPool } from "@/infrastructure/db/pool";
import { pgProspectRepository } from "@/infrastructure/db/prospect-repository";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Utilisateurs",
};

type PageProps = {
  searchParams: Promise<{
    utilisateur?: string;
    prospect?: string;
    origine?: string | string[];
  }>;
};

/**
 * US-PROSPECT-001 — liste des utilisateurs (Server Component, lecture tous rôles).
 * `?utilisateur=<id>` filtre la liste sur un utilisateur (lien depuis une fiche).
 * `?prospect=<id>` reste accepté pour les anciens liens.
 * `?origine=manuel|lien:<libellé>` filtre par origine (absent = toutes).
 */
export default async function ProspectsPage({ searchParams }: PageProps) {
  const context = await getSessionContext();
  if (context === null) {
    redirect("/login");
  }
  if (!actorCan(context.actor, "prospects:list")) {
    redirect("/dashboard");
  }

  const { utilisateur, prospect, origine: origineParam } = await searchParams;
  const filterId = utilisateur ?? prospect;
  const origine = parseProspectOriginFilters(origineParam);
  const pool = getPool();
  const [prospects, linkLabels] = await Promise.all([
    listProspects({ prospects: pgProspectRepository(pool) }, context.actor, origine),
    listProspectLinkLabels({ prospects: pgProspectRepository(pool) }, context.actor),
  ]);

  return (
    <section>
      <div className="page-head">
        <div>
          <span className="eyebrow">Utilisateurs</span>
          <h1 className="text-title">Utilisateurs</h1>
        </div>
      </div>
      <ProspectsTable
        initialProspects={prospects}
        filterProspectId={filterId ?? null}
        origine={prospectOriginFiltersValue(origine)}
        linkLabels={linkLabels}
        canWrite={actorCan(context.actor, "prospects:create")}
      />
    </section>
  );
}
