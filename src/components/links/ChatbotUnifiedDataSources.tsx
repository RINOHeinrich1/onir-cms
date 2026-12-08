"use client";

import { useEffect, useMemo, useState } from "react";
import type { FicheDto } from "@/components/fiches/types";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { listSourceFieldPaths, resolveSourcePathUsage } from "@/domain/conversation-source-fields";
import type { ChatLinkSources } from "@/domain/entities/chat";
import type { ChatbotDataSelection } from "@/domain/entities/chatbot-config";
import {
  type ChatbotDataSource,
  type ChatbotDataSources,
  initialExplicitFieldUsage,
  isFieldUsage,
  resolveFieldUsage,
} from "@/domain/entities/chatbot-information";
import { isIndexableFicheField } from "@/domain/fiche-retrieval";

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

export function initialSources(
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
              const fieldPaths = listSourceFieldPaths(model, models);
              const fieldNames = fieldPaths.map((entry) => entry.path);

              return (
                <article className="chatbot-unified-model" key={model.key}>
                  <div className="chatbot-unified-model-head">
                    <label className="chatbot-tool-toggle">
                      <input
                        type="checkbox"
                        className="chatbot-tool-toggle-input"
                        checked={source.enabled}
                        onChange={(event) => {
                          const enabled = event.target.checked;
                          const newPolicy =
                            enabled && current.models[model.key] === undefined && !source.enabled;
                          update(model.key, {
                            enabled,
                            ...(enabled ? { mode: source.mode } : {}),
                            ...(newPolicy
                              ? {
                                  fieldUsage: initialExplicitFieldUsage(source, fieldNames),
                                }
                              : {}),
                          });
                          if (enabled) setExpanded(model.key);
                        }}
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
                      <legend>Exploitation des champs</legend>
                      <label>
                        Restitution des sources complémentaires
                        <select
                          disabled={source.fieldUsage === undefined}
                          value={source.restitutionTiming ?? "immediate"}
                          onChange={(event) =>
                            update(model.key, {
                              restitutionTiming:
                                event.target.value === "deferred" ? "deferred" : "immediate",
                              ...(event.target.value === "deferred"
                                ? {}
                                : { retrievalTiming: "immediate" }),
                            })
                          }
                        >
                          <option value="immediate">Immédiate (par défaut)</option>
                          <option value="deferred">Publication différée si facultative</option>
                        </select>
                      </label>
                      <p className="hint">
                        La publication différée s’applique aux sources structurées avec politique
                        explicite, si l’IA les sélectionne comme complément non utilisé pour
                        répondre. Les anciens médias et clients restent synchrones. La recherche
                        reste effectuée avant la réponse sauf option ci-dessous.
                      </p>
                      <label>
                        <input
                          type="checkbox"
                          checked={
                            source.retrievalTiming === "deferred" &&
                            source.restitutionTiming === "deferred" &&
                            source.fieldUsage !== undefined
                          }
                          disabled={
                            source.fieldUsage === undefined ||
                            source.restitutionTiming !== "deferred"
                          }
                          onChange={(event) =>
                            update(model.key, {
                              retrievalTiming: event.target.checked ? "deferred" : "immediate",
                            })
                          }
                        />
                        Autoriser la recherche après réponse (compléments facultatifs)
                      </label>
                      <p className="hint">
                        Les données nécessaires restent synchrones. Une analyse d’intention décide
                        du report ; un appel IA supplémentaire est possible. Aucun report en cas de
                        doute.
                      </p>
                      <p className="hint">
                        Exclu : ni recherche ni contexte IA ni restitution. Information : l’IA peut
                        reformuler la valeur dans sa réponse. Information et restitution : la valeur
                        peut aussi être transmise au template.
                      </p>
                      {source.fieldUsage === undefined ? (
                        <div>
                          <p className="hint">
                            Configuration historique : aucun changement tant que vous ne modifiez
                            pas ces réglages. L’activation ou la première modification exclut tous
                            les champs non publics, y compris ceux utilisés auparavant par l’IA.
                            Réactivez les champs utiles individuellement. Information n’est pas
                            confidentiel : l’IA peut reformuler sa valeur. La galerie historique de
                            ce modèle sera désactivée, même si tous ses champs sont autorisés. Les
                            médias et citations joints aux réponses nécessitent une autorisation
                            explicite.
                          </p>
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() =>
                              update(model.key, {
                                fieldUsage: initialExplicitFieldUsage(source, fieldNames),
                              })
                            }
                          >
                            Activer la politique explicite
                          </button>
                        </div>
                      ) : null}
                      {source.fieldUsage !== undefined ? (
                        <p className="hint">
                          Les nouveaux champs sont exclus par défaut. La galerie historique
                          indépendante est désactivée pour ce modèle. Les données déjà communiquées
                          ne sont pas effacées.
                        </p>
                      ) : null}
                      {model.retrieval?.indexFields.some(
                        (indexField) =>
                          !model.fields.some(
                            (field) =>
                              field.name === indexField.name && isIndexableFicheField(field.type),
                          ),
                      ) ? (
                        <p className="hint">
                          Certains champs d’index sont inconnus ou non indexables. Ils seront
                          ignorés. Modifiez la stratégie de récupération du modèle.
                        </p>
                      ) : null}
                      {source.fieldUsage !== undefined &&
                      !model.fields.some(
                        (field) =>
                          isIndexableFicheField(field.type) &&
                          resolveFieldUsage(source, field.name) !== "excluded" &&
                          (model.retrieval === undefined ||
                            model.retrieval.indexFields.some(
                              (indexField) => indexField.name === field.name,
                            )),
                      ) ? (
                        <p className="hint">
                          Aucun champ d’index exploitable : ce modèle ne sera pas recherché.
                        </p>
                      ) : null}
                      {model.fields.some(
                        (field) =>
                          field.type === "file" || field.type === "image" || field.type === "url",
                      ) ? (
                        <p className="hint">
                          Restitution : images, PDF, audio et vidéo compatibles (10 Mio maximum pour
                          les nouveaux imports). Les URL HTTP(S) externes restent accessibles hors
                          du contrôle d’ONIR-CMS et ne sont pas révocables par cette politique.
                        </p>
                      ) : null}
                      {fieldPaths.some((entry) => entry.depth > 0) ? (
                        <p className="hint">
                          Sous-fiches : autorisez explicitement chaque chemin enfant. Le parent
                          limite toujours l’usage effectif de ses descendants. Les chemins non
                          déclarés sont exclus, même si le parent est autorisé. Les ressources
                          internes imbriquées sont autorisées au niveau du chemin exact.
                        </p>
                      ) : null}
                      {fieldPaths.map(({ path, label, field, depth }) => (
                        <label className="chatbot-unified-fiche" key={path}>
                          <span>
                            {label} ({field.type})
                            {depth > 0 &&
                            resolveSourcePathUsage(source, path) !== resolveFieldUsage(source, path)
                              ? " — usage limité par le parent ou la configuration historique"
                              : ""}
                          </span>
                          <select
                            aria-label={`Exploitation : ${label}`}
                            value={
                              depth > 0 && source.fieldUsage === undefined
                                ? "excluded"
                                : resolveFieldUsage(source, path)
                            }
                            onChange={(event) => {
                              const usage = event.target.value;
                              if (!isFieldUsage(usage)) return;
                              const fieldUsage =
                                source.fieldUsage ?? initialExplicitFieldUsage(source, fieldNames);
                              update(model.key, {
                                fieldUsage: { ...fieldUsage, [path]: usage },
                              });
                            }}
                          >
                            <option value="excluded">Exclu</option>
                            <option value="context">Information</option>
                            <option value="context_and_source">Information et restitution</option>
                          </select>
                        </label>
                      ))}
                      {source.fieldUsage !== undefined &&
                      !model.fields.some(
                        (field) => resolveFieldUsage(source, field.name) === "context_and_source",
                      ) ? (
                        <p className="hint">
                          Aucune source structurée ne sera restituée pour ce modèle.
                        </p>
                      ) : null}
                      {model.fields.some(
                        (field) => field.type === "fiche" || field.type === "tableau_de_fiches",
                      ) ? (
                        <p className="hint">
                          Les champs imbriqués utilisent le contrat récursif ; ils ne sont pas
                          encore indexables.
                        </p>
                      ) : null}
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
