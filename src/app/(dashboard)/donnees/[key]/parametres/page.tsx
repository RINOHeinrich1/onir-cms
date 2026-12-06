import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { searchV2PilotEnabled } from "@/application/use-cases/chat/search-v2-turn";
import { getFicheCollecte } from "@/application/use-cases/fiches-collecte/manage-fiche-collectes";
import { FicheCollecteForm } from "@/components/fiches-collecte/FicheCollecteForm";
import { FicheDefaultScopeEditor } from "@/components/fiches-collecte/FicheDefaultScopeEditor";
import { FicheRetrievalEditor } from "@/components/fiches-collecte/FicheRetrievalEditor";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Paramètres du modèle" };

type PageProps = { params: Promise<{ key: string }> };

export default async function DataModelSettingsPage({ params }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (context.actor.organizationId === null) redirect("/dashboard");
  if (!actorCan(context.actor, "fiches_collecte:read")) redirect("/donnees");
  if (!actorCan(context.actor, "fiches_collecte:update")) redirect("/donnees");

  const { key } = await params;
  const models = await pgFicheCollecteRepository(getPool()).list(
    context.actor.organizationId ?? "",
  );
  const summary = models.find((entry) => entry.key === key);
  if (summary === undefined) notFound();
  const fiche = await getFicheCollecte(
    { fiches: pgFicheCollecteRepository(getPool()) },
    context.actor,
    summary.id,
  );

  return (
    <section>
      <nav className="breadcrumb" aria-label="Fil d’Ariane">
        <Link href="/donnees">Données</Link>
        <span>/</span>
        <Link href={`/donnees/${encodeURIComponent(fiche.key)}`}>{fiche.label}</Link>
        <span>/</span>
        <span>Paramètres</span>
      </nav>
      <div className="page-head">
        <div>
          <span className="eyebrow">Données</span>
          <h1 className="text-title">Paramètres — {fiche.label}</h1>
        </div>
      </div>
      {fiche.locked === true || fiche.isDefault === true ? (
        <section className="card">
          <p className="hint">
            Modèle système non modifiable. Dupliquez-le pour créer une version personnalisée.
          </p>
          <p>{fiche.description}</p>
          <ul>
            {fiche.fields.map((field) => (
              <li key={field.name}>
                <strong>{field.label}</strong> — {field.type}
              </li>
            ))}
          </ul>
          <FicheDefaultScopeEditor fiche={fiche} />
        </section>
      ) : (
        <FicheCollecteForm fiche={fiche} />
      )}
      <FicheRetrievalEditor
        fiche={fiche}
        pilotEnabled={searchV2PilotEnabled(
          context.actor.organizationId ?? "",
          process.env.ONIR_SEARCH_V2_ENABLED,
          process.env.ONIR_SEARCH_V2_ORGANIZATIONS,
        )}
      />
    </section>
  );
}
