"use client";
import { useEffect, useRef, useState } from "react";
import type { ProjectCreationPublicState } from "@/application/use-cases/project-creation/project-creation-orchestrator";
import {
  metricLabels,
  type ProgressAction,
  type ProgressEvent,
  type ProgressStage,
  progressLabels,
} from "@/domain/project-creation-progress";
import { readProjectStream } from "./project-stream";

const titles: Record<ProgressAction, string> = {
  describe: "A · Analyse du besoin",
  read: "Reprise du parcours",
  resume: "A · Reprise de l’analyse",
  answers: "B · Réponse libre",
  select: "B · Choix proposé",
  "confirm-revision": "B · Confirmation du besoin",
  compose: "C · Configuration",
  resolve: "C · Préparation du plan",
  commit: "C · Création",
};
const explanations: Partial<Record<ProgressStage, string>> = {
  flow: "Vous pourrez reprendre cette demande. À ce stade, le projet lui-même n’est pas encore créé.",
  merge:
    "Une option prédéfinie apporte des décisions précises. Le serveur vérifie leur compatibilité avec les ressources visées.",
  confirmed:
    "Cette version sert de référence pour générer la configuration. Une nouvelle réponse oblige à vérifier de nouveau les choix.",
  targets:
    "Le moteur distingue les ressources à créer de celles que l’on peut reprendre sans les dupliquer.",
  receipt: "Le serveur associe le plan vérifié à votre session avant de l’exécuter.",
  transaction: "Les opérations sont regroupées pour éviter une création partielle ou en double.",
  context:
    "Ces chiffres décrivent les ressources du contexte préparé. Le besoin et les instructions sont fournis séparément.",
  selected:
    "Le rendu retenu est fourni à part. Ses paramètres et ses contrats limitent ce que l’IA peut proposer.",
  analysis: "L’IA identifie l’objectif, le public, les hypothèses et les questions à poser.",
  interpretation:
    "L’IA propose une nouvelle version du besoin. Votre confirmation reste nécessaire.",
  generation: "L’IA propose un brouillon structuré à partir du besoin confirmé et du rendu retenu.",
  framing:
    "Le serveur vérifie le vocabulaire accepté, les références et les critères de choix du rendu.",
  catalog:
    "Le serveur compare les critères du projet aux versions visibles, à leurs capacités et à vos droits.",
  select: "La décision associée à l’option est appliquée directement, sans appel au modèle.",
  draft:
    "Le serveur lit le JSON et vérifie les champs du brouillon, les paramètres du rendu et les références déclarées.",
  resources:
    "Les références proposées sont rapprochées des ressources autorisées. Aucun modèle n’est créé à cette étape.",
  assembly:
    "Le serveur assemble la description portable ProjectSpec, au même format que pour un import.",
  checked:
    "La couverture vérifie les fonctions déclarées. Elle ne juge pas la qualité du design ou des réponses.",
  plan: "Le serveur compare la préparation aux ressources actuelles de votre organisation.",
  confirm:
    "Le serveur reconstitue le plan. Si les droits ou les ressources ont changé, il peut refuser la création.",
  journal: "Cette opération permet de retrouver le même projet après une perte de connexion.",
  rollback:
    "La demande d’annulation ne suffit pas à prouver que toutes les opérations ont été annulées.",
  read: "Le serveur relit le dernier état enregistré. Ouvrez l’historique enregistré pour consulter les étapes précédentes.",
  reuse:
    "Le moteur vérifie si le résultat existe déjà ou si la première tentative est encore en cours.",
};
type Run = {
  id: number;
  action: ProgressAction;
  start: number;
  events: ProgressEvent[];
  finished?: number;
  status?: number;
  output?: string[];
};

export function projectProgressOutput(state: ProjectCreationPublicState, action: ProgressAction) {
  const lines: string[] = [];
  const { revision: r, composition: c, plan: p } = state;
  if (r && (!c || action === "read")) {
    lines.push(
      `Version ${r.number} · ${r.status === "confirmed" ? "confirmée" : "proposée"} · ${r.brief.name}`,
      r.brief.objective,
      `Public visé · ${r.brief.audience}`,
    );
    lines.push(
      state.useExistingResources
        ? "Réutilisation des ressources autorisée"
        : "Réutilisation des ressources non demandée",
    );
    const criteria = r.framing.criteria;
    lines.push(
      `Canal principal · ${criteria.surface === "widget" ? "Widget" : "Page"}`,
      `Identification · ${criteria.identificationMode}`,
    );
    if (r.changes?.length) lines.push(`Modifications de cette version · ${r.changes.length}`);
    if (r.acceptedDeferred?.length)
      lines.push(`Fonctions différées acceptées · ${r.acceptedDeferred.length}`);
    for (const item of r.framing.intentions) lines.push(`Objectif · ${item}`);
    for (const item of r.framing.assumptions) lines.push(`Hypothèse · ${item}`);
    for (const item of r.framing.openQuestions) lines.push(`À préciser · ${item.question}`);
    for (const item of r.framing.unsupportedPromises) lines.push(`Limite · ${item.requested}`);
    const groups = new Map<string, number>();
    for (const option of r.templateOptions)
      groups.set(option.state, (groups.get(option.state) ?? 0) + 1);
    for (const [label, n] of groups) lines.push(`${label} · ${n}`);
    lines.push(
      `Rendus visuels sélectionnables · ${r.templateOptions.filter((t) => t.selectable).length} sur ${r.templateOptions.length} proposés`,
      r.nativeRendering.available
        ? "Rendu natif disponible"
        : (r.nativeRendering.reason ?? "Rendu natif indisponible"),
    );
  }
  if (c && (action === "compose" || action === "read")) {
    if (c.template) lines.push(`Rendu · ${c.template.key} ${c.template.version}`);
    else if (c.rendering === "native") lines.push("Rendu natif");
    if (c.resources.models.length)
      lines.push(`Modèles de fiches · ${c.resources.models.join(", ")}`);
    if (c.resources.reusedModels.length)
      lines.push(`Réutilisation prévue · ${c.resources.reusedModels.join(", ")}`);
    if (c.resources.views.length) lines.push(`Vues métier · ${c.resources.views.join(", ")}`);
    lines.push(...c.blockers);
    if (c.blockers.length > 0) {
      lines.push(
        "Travail conservé : la dernière préparation admissible reste disponible sans refaire le catalogue.",
      );
      if (c.blockers.some((blocker) => /galerie|liaison de données/i.test(blocker)))
        lines.push("Corriger la galerie");
      lines.push("Modifier mon choix (sans nouvel appel IA)");
      if (c.collectionOptions?.length)
        lines.push("Choisir la fiche de collecte (sans nouvel appel IA)");
      else if (c.retryDraft) lines.push("Régénérer (appel IA payant)");
    }
    if (c.ready && !state.project)
      lines.push("Configuration préparée. La création reste à confirmer.");
  }
  if (p) lines.push(...p.summary, ...p.choices.map((ch) => `À décider · ${ch.subject}`));
  if (state.project) lines.push("Projet enregistré. L’activation est une action distincte.");
  return lines;
}
function elapsed(ms: number) {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
}
function elapsedRun(run: Run, now: number) {
  return elapsed(run.finished ?? Math.max(0, now - run.start));
}
function actor(stage: ProgressStage) {
  if (
    ["analysis", "interpretation", "generation", "received", "ai_failed", "ai_uncertain"].includes(
      stage,
    )
  )
    return "IA";
  if (["committed", "transaction", "rollback", "materialize", "journal"].includes(stage))
    return "PostgreSQL";
  return "ONIR-CMS";
}

export function ProjectTimeline({ runs }: { runs: readonly Run[] }) {
  const [now, setNow] = useState(Date.now);
  const latest = runs.at(-1);
  const panel = useRef<HTMLElement>(null);
  const operation = latest?.id;
  useEffect(() => {
    if (!operation || !panel.current || latest?.action === "read") return;
    const rect = panel.current.getBoundingClientRect();
    if (rect.top < 0 || rect.top > window.innerHeight - 80)
      panel.current.scrollIntoView?.({ block: "start" });
  }, [operation, latest?.action]);
  const running = !!latest && latest.finished === undefined;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [running]);
  if (!latest) return null;
  const last = latest.events.at(-1);
  const current = last?.stage ?? latest.action;
  const knownTokens = (run: Run) =>
    run.events.reduce(
      (sum, event) =>
        sum +
        (event.tokens !== undefined &&
        (event.quality === "measured" || event.quality === "estimated")
          ? event.tokens
          : 0),
      0,
    );
  const runCost = knownTokens(latest);
  const journeyCost = runs.reduce((sum, run) => sum + knownTokens(run), 0);
  const uncertainty = latest.events.some((event) => event.quality === "unknown");
  return (
    <section ref={panel} className="project-progress" aria-label="Suivi de la création">
      <div className="project-progress-live">
        <strong role="status">
          {current === "done" ? `${titles[latest.action]} · ` : ""}
          {progressLabels[current]}
        </strong>
        <span>{elapsedRun(latest, now)}</span>
      </div>
      <p className="project-progress-cost">
        Coût du tour · {runCost.toLocaleString("fr-FR")} tokens mesurés ou estimés
        {uncertainty ? " (consommation inconnue exclue)" : ""} · Opérations affichées ·{" "}
        {journeyCost.toLocaleString("fr-FR")} tokens
      </p>
      <details>
        <summary>
          Comprendre le traitement · {runs.length} {runs.length === 1 ? "opération" : "opérations"}
        </summary>
        <p>
          Les 24 dernières opérations de cette page apparaissent ici, la plus récente en premier.
          Les temps indiquent le moment de chaque événement depuis le début de l’opération.
        </p>
        {[...runs].reverse().map((run) => (
          <section key={run.id} className="project-progress-run">
            <h3>
              {titles[run.action]} · {elapsedRun(run, now)}{" "}
              {run.status !== undefined && run.status >= 400 ? `· Erreur ${run.status}` : ""}
            </h3>
            <ol>
              {run.events.map((e) => (
                <li key={e.seq} data-tone={e.tone}>
                  <small>
                    {actor(e.stage)} · +{elapsed(e.elapsedMs)}
                    {e.attempt
                      ? ` · ${e.attempt > 1 ? "Nouvel essai" : "Tentative"} ${e.attempt}/${e.limit}`
                      : ""}
                  </small>
                  <div>
                    {progressLabels[e.stage]}
                    {e.rule && (
                      <>
                        {" "}
                        · <code>{e.rule}</code>
                      </>
                    )}
                  </div>
                  {explanations[e.stage] && <p>{explanations[e.stage]}</p>}
                  {e.quality && (
                    <b>
                      {e.quality === "unknown"
                        ? "Consommation inconnue"
                        : `${e.tokens?.toLocaleString("fr-FR")} tokens ${e.quality === "estimated" ? "estimés" : "mesurés"}`}
                    </b>
                  )}
                  {e.metrics && (
                    <p>
                      {Object.entries(e.metrics)
                        .map(([k, n]) => `${metricLabels[k as keyof typeof metricLabels]} · ${n}`)
                        .join("   /   ")}
                    </p>
                  )}
                </li>
              ))}
            </ol>
            {run.output?.length ? (
              <div className="project-progress-output">
                <strong>Résultat de cette opération</strong>
                <ul>
                  {run.output.map((line, i, all) => (
                    <li
                      key={JSON.stringify([line, all.slice(0, i).filter((x) => x === line).length])}
                    >
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        ))}
      </details>
    </section>
  );
}

// Memory only, scoped to this wizard. No content is sent to analytics or browser storage.
export function useProjectTimeline() {
  const [runs, setRuns] = useState<Run[]>([]);
  const next = useRef(0);
  async function tracked(action: ProgressAction, url: string, init: RequestInit) {
    const id = ++next.current;
    const start = Date.now();
    const headers = new Headers(init.headers);
    headers.set("accept", "text/event-stream");
    setRuns((previous) => [...previous.slice(-23), { id, action, start, events: [] }]);
    const change = (fn: (r: Run) => Run) =>
      setRuns((old) => old.map((r) => (r.id === id ? fn(r) : r)));
    const trace = (e: ProgressEvent) => change((r) => ({ ...r, events: [...r.events, e] }));
    try {
      const response = await readProjectStream(await fetch(url, { ...init, headers }), trace);
      let lines: string[] = [];
      if (response.ok) {
        try {
          lines = projectProgressOutput(await response.clone().json(), action);
        } catch {
          // A presentation error must not discard a valid business response.
          lines = ["Le résumé détaillé est indisponible."];
        }
      }
      change((r) => ({
        ...r,
        status: response.status,
        finished: Date.now() - start,
        output: lines,
        events: r.events.length
          ? r.events
          : [{ stage: response.ok ? "done" : "failed", seq: 1, elapsedMs: Date.now() - start }],
      }));
      return response;
    } catch (error) {
      change((r) => ({
        ...r,
        finished: Date.now() - start,
        events: [
          ...r.events,
          {
            stage: "interrupted",
            tone: "error",
            seq: r.events.length + 1,
            elapsedMs: Date.now() - start,
          },
        ],
      }));
      throw error;
    }
  }
  return { runs, tracked, reset: () => setRuns([]) };
}
