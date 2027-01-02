"use client";
import { type ReactNode, useId, useState } from "react";
import {
  type DecisionGuidanceAction,
  decisionGuidanceFor,
} from "@/application/use-cases/project-creation/decision-guidance";
import type {
  CreationReadinessStatus,
  RequirementGap,
} from "@/domain/project-bundle/creation-requirements";
import type { CreationState } from "./ProjectCreationWizard";

const labels = [
  "Mon besoin",
  "Présentation",
  "Données",
  "Fonctionnement",
  "Accès",
  "Récapitulatif",
  "Journal",
];
export function GuidedPanel({
  state,
  journal,
  pending,
  show,
  close,
  onAction,
}: {
  state: CreationState | null;
  journal: ReactNode;
  pending: boolean;
  show: boolean;
  close: () => void;
  onAction?: (action: DecisionGuidanceAction, parameter?: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const id = useId();
  const revision = state?.revision;
  const framing = revision?.framing;
  const presentation = revision?.guided?.presentation;
  const summary = state?.composition;
  const models =
    summary?.resources.models ??
    framing?.resourceIntents.filter((r) => r.kind === "model").map((r) => r.label) ??
    [];
  const views =
    summary?.resources.views ??
    framing?.resourceIntents.filter((r) => r.kind === "business_view").map((r) => r.label) ??
    [];
  const access = framing?.criteria.identificationMode;
  const accessLabels: Record<string, string> = {
    internal: "Équipe interne",
    anonymous: "Accès libre",
    contact: "Coordonnées demandées",
    otp: "Vérification par code",
    registered: "Compte obligatoire",
  };
  const readiness = state?.readiness ?? null;
  const readinessStatus: CreationReadinessStatus | null = readiness?.status ?? null;
  const readinessGaps: readonly RequirementGap[] = readiness
    ? [...readiness.contradictions, ...readiness.missing]
    : [];
  const status = pending
    ? "Préparation en cours…"
    : state?.project
      ? "Projet créé"
      : state?.plan?.status === "plan_ready"
        ? "Prêt à créer"
        : state?.plan
          ? "Choix à confirmer"
          : readinessStatus === "contradiction"
            ? "À corriger"
            : readinessStatus === "needs_information"
              ? "À compléter"
              : readinessStatus === "ready_to_confirm"
                ? "Prêt à vérifier"
                : readinessStatus === "ready_to_prepare"
                  ? "Prêt à préparer"
                  : readinessStatus === "blocked"
                    ? "À reformuler"
                    : summary?.blockers.length
                      ? "À corriger"
                      : summary
                        ? "Vérification du plan nécessaire"
                        : revision?.status === "confirmed"
                          ? "Besoin confirmé"
                          : framing?.feasibility === "unsupported"
                            ? "À reformuler"
                            : framing?.openQuestions.length
                              ? "À compléter"
                              : revision
                                ? "À confirmer"
                                : "À décrire";
  const values = [revision?.brief.objective, revision?.brief.audience];
  const list = (items: readonly string[], empty: string) =>
    items.length ? (
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    ) : (
      <p>{empty}</p>
    );
  const tabs = [
    <div key="need">
      {values.map((v) => v && <p key={v}>{v}</p>)}
      {list(
        framing?.assumptions ?? [],
        revision ? "" : "Décrivez votre activité dans la discussion.",
      )}
    </div>,
    <div key="visual">
      <p>
        {summary?.template?.key ??
          (summary?.rendering === "native"
            ? "Assistant natif"
            : (presentation?.name ?? "À choisir dans le fil"))}
      </p>
      {presentation &&
        !summary &&
        presentation.fields.map((f) => (
          <p key={f.key}>
            <strong>{f.label}</strong>
            <br />
            {presentation.values[f.key] ?? "À proposer par le moteur"}
          </p>
        ))}
    </div>,
    <div key="data">
      <strong>Fiches prévues</strong>
      {list(models, "Aucune fiche prévue pour le moment.")}
      <strong>Vues métier</strong>
      {list(views, "Aucune vue prévue.")}
    </div>,
    <div key="usage">{list(framing?.intentions ?? [], "Aucun usage défini.")}</div>,
    <div key="access">
      <p>{access ? (accessLabels[access] ?? "À préciser") : "À préciser"}</p>
      {framing?.decisions.map((d) =>
        d.kind === "set_registration_policy" ? (
          <p key="account">
            Approbation {d.approvalRequired ? "requise" : "facultative"} · Double authentification{" "}
            {d.twoFactorRequired ? "requise" : "facultative"}
          </p>
        ) : null,
      )}
    </div>,
    <div key="summary">
      {list(state?.plan?.summary ?? summary?.blockers ?? [], status)}
      {framing?.unsupportedPromises.map((p) => (
        <p key={p.requested}>Différé ou à revoir · {p.requested}</p>
      ))}
    </div>,
    <div key="journal">{journal}</div>,
  ];
  return (
    <aside hidden={!show} className="guide-panel project-ai-card" aria-label="Mon projet">
      <div className="project-ai-actions">
        <strong>{revision?.brief.name ?? "Mon projet"}</strong>
        <button className="btn ghost" type="button" onClick={close}>
          Masquer
        </button>
      </div>
      <p role="status">{status}</p>
      {readinessGaps.length > 0 ? (
        <section className="guide-readiness" aria-label="Points de cadrage">
          {readinessGaps
            .filter(
              (gap, index, all) =>
                all.findIndex(
                  (candidate) =>
                    candidate.code === gap.code && candidate.parameter === gap.parameter,
                ) === index,
            )
            .map((gap) => {
              const byCode = decisionGuidanceFor(gap.code);
              const guidance =
                byCode.code === "generic"
                  ? decisionGuidanceFor(gap.legacyErrorCodes[0] ?? "")
                  : byCode;
              return (
                <div key={`${gap.code}:${gap.parameter ?? ""}`} className="project-ai-field">
                  <strong>{guidance.title}</strong>
                  <p>{guidance.message}</p>
                  <div className="project-ai-actions">
                    {guidance.actions.map((action) => (
                      <button
                        key={action.code}
                        type="button"
                        className="btn ghost"
                        disabled={pending}
                        onClick={() => onAction?.(action, gap.parameter)}
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
        </section>
      ) : null}
      <div role="tablist" aria-label="Suivi du projet">
        {labels.map((label, i) => (
          <button
            key={label}
            id={id + "t" + i}
            aria-controls={id + "p" + i}
            type="button"
            role="tab"
            aria-selected={i === index}
            tabIndex={i === index ? 0 : -1}
            onClick={() => setIndex(i)}
            onKeyDown={(e) => {
              const next = (
                {
                  ArrowRight: (i + 1) % labels.length,
                  ArrowLeft: (i + labels.length - 1) % labels.length,
                  Home: 0,
                  End: labels.length - 1,
                } as Record<string, number>
              )[e.key];
              if (typeof next === "number") {
                e.preventDefault();
                setIndex(next);
                document.getElementById(id + "t" + next)?.focus();
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {tabs.map((tab, i) => (
        <div
          role="tabpanel"
          hidden={i !== index}
          key={tab.key}
          id={id + "p" + i}
          aria-labelledby={id + "t" + i}
        >
          {tab}
        </div>
      ))}
    </aside>
  );
}
