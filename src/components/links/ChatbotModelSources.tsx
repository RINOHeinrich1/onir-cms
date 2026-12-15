"use client";

import { useEffect, useState } from "react";
import type { FicheDto } from "@/components/fiches/types";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { UiSelect } from "@/components/ui/UiSelect";
import type {
  ChatbotModelSource,
  ChatbotModelSources as ChatbotModelSourcesValue,
} from "@/domain/entities/chatbot-information";

type ModelKey = keyof ChatbotModelSourcesValue;

const MODELS: Array<{ key: ModelKey; label: string }> = [
  { key: "connaissances", label: "Connaissances" },
  { key: "photos", label: "Photos" },
  { key: "liens", label: "Liens" },
];

function allEnabled(): ChatbotModelSourcesValue {
  return {
    connaissances: { enabled: true, mode: "all", ficheIds: [] },
    photos: { enabled: true, mode: "all", ficheIds: [] },
    liens: { enabled: true, mode: "all", ficheIds: [] },
  };
}

/** Restriction des sources du chatbot aux fiches d’un modèle donné. */
export function ChatbotModelSources({
  value,
  onChange,
}: {
  value: ChatbotModelSourcesValue | undefined;
  onChange: (next: ChatbotModelSourcesValue) => void;
}) {
  const [models, setModels] = useState<FicheCollecteDto[]>([]);
  const [fiches, setFiches] = useState<FicheDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const current = value ?? allEnabled();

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
        setError("Impossible de charger les modèles de fiches.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  function update(key: ModelKey, patch: Partial<ChatbotModelSource>): void {
    onChange({
      ...current,
      [key]: { ...current[key], ...patch },
    });
  }

  function toggleFiche(key: ModelKey, ficheId: string): void {
    const source = current[key];
    const ids = source.ficheIds.includes(ficheId)
      ? source.ficheIds.filter((id) => id !== ficheId)
      : [...source.ficheIds, ficheId];
    update(key, { mode: "selected", ficheIds: ids });
  }

  return (
    <section className="chatbot-model-sources" aria-label="Sources par modèle de fiches">
      <div className="chatbot-step-head">
        <h4>Sources par modèle</h4>
        <p className="hint">
          Restreignez chaque source du chatbot aux fiches d’un modèle. Laissez vide ou sur « Toutes
          » pour ne pas restreindre.
        </p>
      </div>
      {loading ? <p className="hint">Chargement des modèles…</p> : null}
      {error !== null ? <div className="alert error">{error}</div> : null}
      {!loading && error === null ? (
        <div className="chatbot-model-source-list">
          {MODELS.map(({ key, label }) => {
            const model = models.find((entry) => entry.key === key);
            const source = current[key];
            const modelFiches =
              model === undefined
                ? []
                : fiches.filter((fiche) => fiche.ficheCollecteId === model.id);
            return (
              <div key={key} className="chatbot-model-source-card">
                <div className="chatbot-model-source-head">
                  <label className="chatbot-tool-toggle">
                    <input
                      type="checkbox"
                      className="chatbot-tool-toggle-input"
                      checked={source.enabled}
                      onChange={(event) => update(key, { enabled: event.target.checked })}
                    />
                    <span className="chatbot-tool-toggle-track" aria-hidden="true" />
                    <span className="chatbot-tool-toggle-text">{model?.label ?? label}</span>
                  </label>
                  <UiSelect
                    value={source.mode}
                    disabled={!source.enabled}
                    onChange={(event) =>
                      update(key, {
                        mode: event.target.value === "selected" ? "selected" : "all",
                      })
                    }
                  >
                    <option value="all">Toutes les fiches</option>
                    <option value="selected">Fiches sélectionnées</option>
                  </UiSelect>
                </div>
                {source.enabled && source.mode === "selected" ? (
                  <div className="chatbot-model-fiches">
                    {modelFiches.length === 0 ? (
                      <p className="hint">Aucune fiche dans ce modèle.</p>
                    ) : (
                      modelFiches.map((fiche) => (
                        <label key={fiche.id} className="chatbot-model-fiche">
                          <input
                            type="checkbox"
                            checked={source.ficheIds.includes(fiche.id)}
                            onChange={() => toggleFiche(key, fiche.id)}
                          />
                          <span>{String(fiche.data.titre ?? fiche.data.libelle ?? fiche.id)}</span>
                        </label>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
