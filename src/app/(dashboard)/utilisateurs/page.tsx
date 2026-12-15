import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import {
  listAppUserLinkLabels,
  listAppUsers,
} from "@/application/use-cases/app-users/list-app-users";
import { AppUsersTable } from "@/components/app-users/AppUsersTable";
import { appUserOriginFiltersValue, parseAppUserOriginFilters } from "@/domain/entities/app-user";
import { pgAppUserRepository } from "@/infrastructure/db/app-user-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Utilisateurs",
};

type PageProps = {
  searchParams: Promise<{
    utilisateur?: string;
    appUser?: string;
    prospect?: string;
    origine?: string | string[];
  }>;
};

/**
 * US-APP_USER-001 — liste des utilisateurs (Server Component, lecture tous rôles).
 * `?utilisateur=<id>` filtre la liste sur un utilisateur (lien depuis une fiche).
 * `?prospect=<id>` et `?appUser=<id>` restent acceptés pour les anciens liens.
 * `?origine=manuel|lien:<libellé>` filtre par origine (absent = toutes).
 */
export default async function AppUsersPage({ searchParams }: PageProps) {
  const context = await getSessionContext();
  if (context === null) {
    redirect("/login");
  }
  if (!actorCan(context.actor, "app_users:list")) {
    redirect("/dashboard");
  }

  const { utilisateur, appUser, prospect, origine: origineParam } = await searchParams;
  const filterId = utilisateur ?? appUser ?? prospect;
  const origine = parseAppUserOriginFilters(origineParam);
  const pool = getPool();
  const [appUsers, linkLabels] = await Promise.all([
    listAppUsers({ appUsers: pgAppUserRepository(pool) }, context.actor, origine),
    listAppUserLinkLabels({ appUsers: pgAppUserRepository(pool) }, context.actor),
  ]);

  return (
    <section>
      <div className="page-head">
        <div>
          <span className="eyebrow">Utilisateurs</span>
          <h1 className="text-title">Utilisateurs</h1>
        </div>
      </div>
      <AppUsersTable
        initialAppUsers={appUsers}
        filterAppUserId={filterId ?? null}
        origine={appUserOriginFiltersValue(origine)}
        linkLabels={linkLabels}
        canWrite={actorCan(context.actor, "app_users:create")}
      />
    </section>
  );
}
