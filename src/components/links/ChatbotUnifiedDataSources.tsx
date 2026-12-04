"use client";

import { useEffect, useMemo, useState } from "react";
import type { FicheDto } from "@/components/fiches/types";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import type { ChatLinkSources } from "@/domain/entities/chat";
import type { ChatbotDataSelection } from "@/domain/entities/chatbot-config";
import type { ChatbotDataSource, ChatbotDataSources } from "@/domain/entities/chatbot-information";

const PAGE_SIZE = 6;

function isEligible(
  fiche: FicheDto,
  model: FicheCollecteDto,
  chatLinkId: string | null | undefined,
): boolean {
  if (fiche.archivee) return false;
  if (fiche.scopeMode === "none") return false;
  if (fiche.scopeMode === "global") return true;
  if (chatLinkId === null || chatLinkId === undefined) return true;
  if (fiche.scopeMode === "restricted") return (fiche.chatLinkIds ?? []).includes(chatLinkId);
  if (fiche.scopeMode === "inherit") {
    return model.scopeMode !== "restricted" || (model.chatLinkIds ?? []).includes(chatLinkId);
  }
  return false;
}

function initialSources(
  models: FicheCollecteDto[],
  value: ChatbotDataSources | undefined,
  sources: ChatLinkSources,
  selection: ChatbotDataSelection,
  mediaSelection: ChatbotDataSelection,
): ChatbotDataSources {
  if (value !== undefined) return value;
  const result: Record<string, ChatbotDataSource> = {};
  for (const model of models) {
    if (model.key === "connaissances") {
      result[model.key] = {
        enabled: sources.connaissances,
        mode: selection.mode,
        ficheIds: selection.connaissanceIds,
      };
    } else if (model.key === "photos") {
      result[model.key] = {
        enabled: sources.phototheque,
        mode: mediaSelection.mode,
        ficheIds: mediaSelection.mediaIds,
      };
    } else if (model.key === "liens") {
      result[model.key] = {
        enabled: sources.lien,
        mode: mediaSelection.mode,
        ficheIds: mediaSelection.mediaIds,
      };
    } else {
      result[model.key] = { enabled: false, mode: "all", ficheIds: [] };
    }
  }
  return { models: result };
}

/** Bloc unique de sources : tous les modèles de fiches, toutes ou spécifiques. */
export function ChatbotUnifiedDataSources({
  value,
  onChange,
  sources,
  selection,
  mediaSelection,
  chatLinkId,
}: {
  value: ChatbotDataSources | undefined;
  onChange: (next: ChatbotDataSources) => void;
  sources: ChatLinkSources;
  selection: ChatbotDataSelection;
  mediaSelection: ChatbotDataSelection;
  chatLinkId?: string | null | undefined;
}) {
  const [models, setModels] = useState<FicheCollecteDto[]>([]);
  const [fiches, setFiches] = useState<FicheDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modelQuery, setModelQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [ficheQueries, setFicheQueries] = useState<Record<string, string>>({});
  const [pages, setPages] = useState<Record<string, number>>({});
  const current = value ?? initialSources(models, value, sources, selection, mediaSelection);

  useEffect(() => {
    async function load(): Promise<void> {
      setLoading(true);
      setError(null);
      try {
        const [modelsResponse, fichesResponse] = await Promise.all([
          fetch("/api/fiches-collecte", { cache: "no-store" }),
          fetch("/api/fiches", { cache: "no-store" }),
        ]);
        if (!modelsResponse.ok || !fichesResponse.ok) throw new Error("Chargement impossible");
        const modelsJson = (await modelsResponse.json()) as { fiches?: FicheCollecteDto[] };
        const fichesJson = (await fichesResponse.json()) as { fiches?: FicheDto[] };
        setModels(modelsJson.fiches ?? []);
        setFiches(fichesJson.fiches ?? []);
      } catch {
        setError("Impossible de charger les données.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  function update(key: string, patch: Partial<ChatbotDataSource>): void {
    onChange({
      ...current,
      models: {
        ...current.models,
        [key]: {
          enabled: false,
          mode: "all",
          ficheIds: [],
          ...current.models[key],
          ...patch,
        },
      },
    });
  }

  const filteredModels = useMemo(() => {
    const needle = modelQuery.trim().toLowerCase();
    if (needle === "") return models;
    return models.filter((model) =>
      `${model.label} ${model.key} ${model.description}`.toLowerCase().includes(needle),
    );
  }, [modelQuery, models]);

  return (
    <section className="chatbot-unified-data" aria-label="Données utilisables">
      <div className="chatbot-step-head">
        <h4>Données utilisables</h4>
        <p className="hint">
          Cochez les modèles utilisables par ce chatbot. Pour chaque modèle, utilisez toutes les
          fiches ou choisissez-en.
        </p>
      </div>
      {loading ? <p className="hint">Chargement des données…</p> : null}
      {error !== null ? <div className="alert error">{error}</div> : null}
      {!loading && error === null ? (
        <>
          <input
            className="chatbot-unified-search"
            type="search"
            placeholder="Rechercher un modèle…"
            value={modelQuery}
            onChange={(event) => setModelQuery(event.target.value)}
          />
          <div className="chatbot-unified-models">
            {filteredModels.map((model) => {
              const source: ChatbotDataSource = current.models[model.key] ?? {
                enabled: false,
                mode: "all",
                ficheIds: [],
              };
              const modelFiches = fiches.filter(
                (fiche) => fiche.ficheCollecteId === model.id || fiche.ficheKey === model.key,
              );
              const query = ficheQueries[model.key] ?? "";
              const needle = query.trim().toLowerCase();
              const matched =
                needle === ""
                  ? modelFiches
                  : modelFiches.filter((fiche) =>
                      JSON.stringify(fiche.data).toLowerCase().includes(needle),
                    );
              const page = pages[model.key] ?? 0;
              const pageCount = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
              const pageItems = matched.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
              const isOpen = expanded === model.key;

              return (
                <article className="chatbot-unified-model" key={model.key}>
                  <div className="chatbot-unified-model-head">
                    <label className="chatbot-tool-toggle">
                      <input
                        type="checkbox"
                        className="chatbot-tool-toggle-input"
                        checked={source.enabled}
                        onChange={(event) =>
                          update(model.key, {
                            enabled: event.target.checked,
                            ...(event.target.checked ? { mode: source.mode } : {}),
                          })
                        }
                      />
                      <span className="chatbot-tool-toggle-track" aria-hidden="true" />
                      <span className="chatbot-tool-toggle-text">
                        {model.label} <span className="muted-text">({modelFiches.length})</span>
                      </span>
                    </label>
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={() => setExpanded(isOpen ? null : model.key)}
                    >
                      {isOpen ? "Réduire" : "Configurer"}
                    </button>
                  </div>
                  {source.enabled ? (
                    <div className="chatbot-unified-mode">
                      <label>
                        <input
                          type="radio"
                          name={`source-${model.key}`}
                          checked={source.mode === "all"}
                          onChange={() => update(model.key, { mode: "all", ficheIds: [] })}
                        />
                        Toutes les fiches du modèle
                      </label>
                      <label>
                        <input
                          type="radio"
                          name={`source-${model.key}`}
                          checked={source.mode === "selected"}
                          onChange={() => update(model.key, { mode: "selected" })}
                        />
                        Fiches spécifiques
                      </label>
                    </div>
                  ) : null}
                  {source.enabled && isOpen ? (
                    <fieldset className="chatbot-unified-fiches">
                      <legend>Champs restituables au visiteur</legend>
                      <p className="hint">
                        Les champs non cochés ne sont pas restitués comme données structurées. Ils
                        peuvent néanmoins servir à la réponse IA. Ne sélectionnez pas de fiche
                        confidentielle comme source de réponse.
                      </p>
                      {model.fields
                        .filter(
                          (field) => field.type !== "fiche" && field.type !== "tableau_de_fiches",
                        )
                        .map((field) => (
                          <label className="chatbot-unified-fiche" key={field.name}>
                            <input
                              type="checkbox"
                              checked={source.publicFields?.includes(field.name) ?? false}
                              onChange={(event) => {
                                const fields = source.publicFields ?? [];
                                update(model.key, {
                                  publicFields: event.target.checked
                                    ? [...fields, field.name]
                                    : fields.filter((name) => name !== field.name),
                                });
                              }}
                            />
                            <span>
                              {field.label} ({field.type})
                            </span>
                          </label>
                        ))}
                    </fieldset>
                  ) : null}
                  {source.enabled && isOpen && source.mode === "selected" ? (
                    <div className="chatbot-unified-fiches">
                      <input
                        type="search"
                        placeholder="Rechercher une fiche…"
                        value={query}
                        onChange={(event) => {
                          setFicheQueries((current) => ({
                            ...current,
                            [model.key]: event.target.value,
                          }));
                          setPages((current) => ({ ...current, [model.key]: 0 }));
                        }}
                      />
                      <div className="chatbot-unified-fiche-list">
                        {pageItems.length === 0 ? (
                          <p className="hint">Aucune fiche.</p>
                        ) : (
                          pageItems.map((fiche) => {
                            const title =
                              String(
                                fiche.data.titre ??
                                  fiche.data.libelle ??
                                  fiche.data.nom ??
                                  fiche.id,
                              ).trim() || "Fiche sans titre";
                            const eligible = isEligible(fiche, model, chatLinkId);
                            return (
                              <div className="chatbot-unified-fiche-row" key={fiche.id}>
                                <label className="chatbot-unified-fiche">
                                  <input
                                    type="checkbox"
                                    disabled={!eligible}
                                    checked={eligible && source.ficheIds.includes(fiche.id)}
                                    onChange={() => {
                                      if (!eligible) return;
                                      update(model.key, {
                                        ficheIds: source.ficheIds.includes(fiche.id)
                                          ? source.ficheIds.filter((id) => id !== fiche.id)
                                          : [...source.ficheIds, fiche.id],
                                      });
                                    }}
                                  />
                                  <span>{title}</span>
                                  {eligible ? null : (
                                    <span className="badge muted">
                                      {fiche.scopeMode === "none" ? "Sans accès" : "Restreinte"}
                                    </span>
                                  )}
                                </label>
                                <a
                                  className="btn ghost small"
                                  href={`/donnees/${encodeURIComponent(model.key)}/${fiche.id}`}
                                  title="Ouvrir la fiche"
                                  aria-label={`Ouvrir ${title}`}
                                >
                                  ⚙
                                </a>
                              </div>
                            );
                          })
                        )}
                      </div>
                      {pageCount > 1 ? (
                        <div className="chatbot-unified-pagination">
                          <button
                            type="button"
                            className="btn ghost small"
                            disabled={page === 0}
                            onClick={() =>
                              setPages((current) => ({ ...current, [model.key]: page - 1 }))
                            }
                          >
                            Précédent
                          </button>
                          <span>
                            {page + 1} / {pageCount}
                          </span>
                          <button
                            type="button"
                            className="btn ghost small"
                            disabled={page + 1 >= pageCount}
                            onClick={() =>
                              setPages((current) => ({ ...current, [model.key]: page + 1 }))
                            }
                          >
                            Suivant
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </>
      ) : null}
    </section>
  );
}
