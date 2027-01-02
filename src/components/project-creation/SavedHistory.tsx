"use client";
import { useState } from "react";
import type { ProjectHistory } from "@/application/use-cases/project-creation/project-history";
import { progressLabels } from "@/domain/project-creation-progress";

export function SavedHistory({ flowId }: { flowId: string }) {
  const [page, setPage] = useState<ProjectHistory | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function load(before?: string | null) {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const query = new URLSearchParams({ history: "1" });
      if (before) query.set("before", before);
      const response = await fetch(
        `/api/project-creations/${encodeURIComponent(flowId)}/journal?${query}`,
        { cache: "no-store", credentials: "same-origin" },
      );
      if (!response.ok) throw new Error();
      setPage((await response.json()) as ProjectHistory);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="project-progress" aria-label="Historique enregistré">
      <button type="button" className="btn ghost" disabled={pending} onClick={() => void load()}>
        {page ? "Revenir aux derniers événements" : "Afficher l’historique du parcours"}
      </button>
      {pending && <p role="status">Lecture du journal…</p>}
      {failed && <p role="alert">Historique indisponible. Vous pouvez continuer votre projet.</p>}
      {page && (
        <>
          <p>
            Parcours entier · {page.usage.measured} tokens mesurés · {page.usage.estimated} estimés
            · {page.usage.unknown} tentatives au coût inconnu
          </p>
          <p>
            Événements enregistrés, du plus récent au plus ancien. Les anciennes étapes peuvent être
            incomplètes. Les totaux proviennent du compteur IA.
          </p>
          {!page.events.length && <p>Aucun événement enregistré pour cette période.</p>}
          <ol>
            {page.events.map((event) => (
              <li
                key={event.key}
                data-tone={event.error ? "error" : event.warning ? "warning" : "step"}
              >
                <small>
                  {new Date(event.date).toLocaleString("fr-FR")} · +{event.elapsed} ms
                  {event.attempt ? ` · Essai ${event.attempt}` : ""}
                </small>
                <div>
                  {event.error ? "Échec · " : event.warning ? "À vérifier · " : ""}
                  {event.stage ? progressLabels[event.stage] : "Étape historique"}
                </div>
                {event.tokens !== null && (
                  <span>
                    {event.tokens} tokens {event.estimated ? "estimés" : "mesurés"}
                  </span>
                )}
                {event.unknown && <span>Consommation inconnue</span>}
              </li>
            ))}
          </ol>
          {page.before && (
            <button
              type="button"
              className="btn ghost"
              disabled={pending}
              onClick={() => void load(page.before)}
            >
              Événements plus anciens
            </button>
          )}
        </>
      )}
    </section>
  );
}
