import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { getFicheCollecte } from "@/application/use-cases/fiches-collecte/manage-fiche-collectes";
import { FicheCollecteForm } from "@/components/fiches-collecte/FicheCollecteForm";
import { FicheDefaultScopeEditor } from "@/components/fiches-collecte/FicheDefaultScopeEditor";
import { FicheRetrievalEditor } from "@/components/fiches-collecte/FicheRetrievalEditor";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Modifier le modèle de fiches",
};

type PageProps = { params: Promise<{ id: string }> };

export default async function EditFicheCollectePage({ params }: PageProps) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "fiches_collecte:read")) redirect("/dashboard");
  if (!actorCan(context.actor, "fiches_collecte:update")) redirect("/fiches-collecte");

  const { id } = await params;
  const fiche = await getFicheCollecte(
    { fiches: pgFicheCollecteRepository(getPool()) },
    context.actor,
    id,
  );

  return (
    <section>
      <div className="page-head">
        <div>
          <span className="eyebrow">Modèles de fiches</span>
          <h1 className="text-title">{fiche.label}</h1>
        </div>
      </div>
      {fiche.locked === true || fiche.isDefault === true ? (
        <section className="card">
          <p className="hint">
            Modèle système non modifiable. Dupliquez-le pour créer une version personnalisée.
          </p>
          <p>{fiche.description}</p>
          <p className="hint">
            Récupération :{" "}
            {fiche.retrieval === undefined ? "non configurée" : JSON.stringify(fiche.retrieval)}
          </p>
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
      <FicheRetrievalEditor fiche={fiche} />
    </section>
  );
}
