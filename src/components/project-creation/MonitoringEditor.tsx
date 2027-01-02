"use client";
import { useState } from "react";
import type { MonitoringSummary } from "@/domain/project-bundle/project-monitoring";

const labels: Record<string, string> = {
  sum: "Total",
  avg: "Moyenne",
  min: "Minimum",
  max: "Maximum",
  count: "Nombre",
  countDistinct: "Nombre distinct",
  median: "Médiane",
  page: "Page",
  widget: "Widget",
  chat: "Conversation",
};
type Props = {
  state: MonitoringSummary;
  disabled: boolean;
  save: (edit: Record<string, unknown>) => void;
};
export function MonitoringEditor({ state, disabled, save }: Props) {
  const [key, setKey] = useState(
    state.transfer?.key ?? (state.collections.length === 1 ? state.collections[0]?.key : "") ?? "",
  );
  const source = state.collections.find((f) => f.key === key);
  if (
    !state.indicators.length &&
    !state.collections.length &&
    !state.transferRequired &&
    !state.transfer
  )
    return null;
  return (
    <section className="project-ai-card project-monitoring">
      {state.indicators.length > 0 && <h2>Vos indicateurs</h2>}
      {state.indicators.map((v) => (
        <div key={v.ref}>
          <strong>{v.title}</strong>
          <p>{v.question}</p>
          <p>
            {v.surfaces.length
              ? v.surfaces.map((s) => labels[s] ?? s).join(" · ")
              : "Vue sans affichage actif"}{" "}
            {v.columns.join(", ")}
          </p>
          {v.metrics.map((m) => (
            <div key={m.alias}>
              <p>
                {labels[m.op] ?? m.op} {m.field && <>sur « {m.field} »</>}
              </p>
              {m.editable && (
                <details>
                  <summary>Modifier le calcul</summary>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      save({
                        kind: "metric",
                        ref: v.ref,
                        op: f.get("op"),
                        title: f.get("title"),
                        question: f.get("question"),
                      });
                    }}
                  >
                    <label className="project-ai-field">
                      Calcul
                      <select disabled={disabled} name="op" defaultValue={m.op}>
                        {["sum", "avg", "min", "max"].map((op) => (
                          <option key={op} value={op}>
                            {labels[op]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="project-ai-field">
                      Nouveau titre
                      <input required maxLength={100} name="title" placeholder={v.title} />
                    </label>
                    <label className="project-ai-field">
                      Nouvelle question
                      <input required maxLength={500} name="question" placeholder={v.question} />
                    </label>
                    <button type="submit" disabled={disabled} className="btn">
                      Vérifier le calcul
                    </button>
                  </form>
                </details>
              )}
            </div>
          ))}
          {v.parameters.map((p) => (
            <form
              key={p.key}
              onSubmit={(e) => {
                e.preventDefault();
                const raw = String(new FormData(e.currentTarget).get("value") ?? "");
                save({
                  kind: "default",
                  ref: v.ref,
                  key: p.key,
                  value:
                    p.type === "boolean"
                      ? raw === "true"
                      : p.type === "integer" || p.type === "number"
                        ? Number(raw)
                        : raw,
                });
              }}
            >
              <label className="project-ai-field" htmlFor={`filter-${v.ref}-${p.key}`}>
                {p.label} par défaut
                {p.type === "boolean" || p.type === "enum" ? (
                  <select
                    id={`filter-${v.ref}-${p.key}`}
                    name="value"
                    defaultValue={p.value}
                    required
                  >
                    <option value="">Choisir</option>
                    {p.type === "boolean" ? (
                      <>
                        <option value="true">Oui</option>
                        <option value="false">Non</option>
                      </>
                    ) : (
                      p.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))
                    )}
                  </select>
                ) : (
                  <input
                    id={`filter-${v.ref}-${p.key}`}
                    name="value"
                    type={
                      p.type === "number" || p.type === "integer"
                        ? "number"
                        : p.type === "date"
                          ? "date"
                          : "text"
                    }
                    step={p.type === "integer" ? 1 : "any"}
                    defaultValue={p.value}
                    required
                  />
                )}
              </label>
              <button type="submit" disabled={disabled} className="btn">
                Appliquer ce filtre
              </button>
            </form>
          ))}
        </div>
      ))}
      {state.transfer && (
        <p>
          <strong>Transmission désactivée</strong> · Après validation de «{" "}
          {state.collections.find((c) => c.key === state.transfer?.key)?.label ??
            state.transfer.key}{" "}
          » · Champs choisis : {state.transfer.fields.join(", ")}
        </p>
      )}
      {state.transferRequired && !state.collections.length && (
        <p role="alert">
          La transmission demandée requiert une fiche partagée et le droit de créer des webhooks.
        </p>
      )}
      {state.collections.length > 0 && (
        <details open={state.transferRequired && !state.transfer}>
          <summary>
            {state.transfer
              ? "Modifier la transmission"
              : state.transferRequired
                ? "Quels champs transmettre après validation ?"
                : "Transmettre une fiche validée à un autre service (facultatif)"}
          </summary>
          <p>
            Seuls les champs cochés seront envoyés par POST HTTPS après activation manuelle. Vous
            renseignerez la destination à la confirmation finale.
          </p>
          <label className="project-ai-field">
            Fiche
            <select value={key} disabled={disabled} onChange={(e) => setKey(e.target.value)}>
              <option value="">Choisir une fiche</option>
              {state.collections.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          {source && (
            <form
              key={source.key}
              onSubmit={(e) => {
                e.preventDefault();
                save({
                  kind: "transfer",
                  key: source.key,
                  fields: new FormData(e.currentTarget).getAll("fields"),
                });
              }}
            >
              <fieldset disabled={disabled}>
                <legend>Champs à transmettre</legend>
                {source.fields.map((f) => (
                  <label key={f.key}>
                    <input
                      type="checkbox"
                      name="fields"
                      value={f.key}
                      defaultChecked={
                        state.transfer?.key === key && state.transfer.fields.includes(f.key)
                      }
                    />{" "}
                    {f.label}
                  </label>
                ))}
              </fieldset>
              <button type="submit" disabled={disabled} className="btn">
                Préparer la transmission
              </button>
            </form>
          )}
          {state.transfer && !state.transferRequired && (
            <button
              type="button"
              disabled={disabled}
              className="btn ghost"
              onClick={() => save({ kind: "remove_transfer" })}
            >
              Retirer la transmission
            </button>
          )}
        </details>
      )}
      <small>
        Chaque modification vérifie à nouveau le projet sans appel IA. Le récapitulatif devra être
        confirmé.
      </small>
    </section>
  );
}
