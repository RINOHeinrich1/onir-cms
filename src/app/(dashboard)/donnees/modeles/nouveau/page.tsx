import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { FicheCollecteForm } from "@/components/fiches-collecte/FicheCollecteForm";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Nouveau modèle de fiches" };

export default async function NewDataModelPage() {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "fiches_collecte:create")) redirect("/donnees");

  return (
    <section>
      <nav className="breadcrumb" aria-label="Fil d’Ariane">
        <Link href="/donnees">Données</Link>
        <span>/</span>
        <span>Nouveau modèle</span>
      </nav>
      <div className="page-head">
        <div>
          <span className="eyebrow">Données</span>
          <h1 className="text-title">Nouveau modèle de fiches</h1>
        </div>
      </div>
      <FicheCollecteForm fiche={null} />
    </section>
  );
}
