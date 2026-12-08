"use client";
import { useEffect, useState } from "react";
import { DataRecordForm } from "@/components/fiches/DataRecordDialog";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { Modal } from "@/components/ui/Modal";
import type { ChatLinkSources } from "@/domain/entities/chat";
import type { ChatbotDataSelection } from "@/domain/entities/chatbot-config";
import type {
  ChatbotDataSources,
  ChatbotInformationSources,
  ChatbotModelSources,
} from "@/domain/entities/chatbot-information";
import { ChatbotUnifiedDataSources } from "./ChatbotUnifiedDataSources";
import { type ChatbotDataDraft, draftRecordLabel, nextDraftId } from "./chatbot-data-draft";
import { legacySourcesForEditor } from "./chatbot-source-draft";

export function ChatbotDataStep({
  value,
  onChange,
  selection,
  mediaSelection,
  chatLinkId,
  sources,
  dataSources,
  modelSources,
  legacyInformationSources,
  onDataSourcesChange,
}: {
  value: ChatbotDataDraft;
  onChange: (next: ChatbotDataDraft) => void;
  selection: ChatbotDataSelection;
  mediaSelection: ChatbotDataSelection;
  chatLinkId?: string | null;
  sources: ChatLinkSources;
  dataSources: ChatbotDataSources | undefined;
  modelSources?: ChatbotModelSources | undefined;
  legacyInformationSources?: ChatbotInformationSources | undefined;
  onDataSourcesChange: (next: ChatbotDataSources) => void;
}) {
  const [models, setModels] = useState<FicheCollecteDto[]>([]);
  const [modelKey, setModelKey] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/fiches-collecte", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Modèles indisponibles");
        const json = (await response.json()) as { fiches?: FicheCollecteDto[] };
        if (!cancelled) setModels(json.fiches ?? []);
      })
      .catch(() => {
        if (!cancelled) setError("Impossible de charger les modèles.");
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const model = models.find((entry) => entry.key === modelKey);
  const updateDataSources = onDataSourcesChange;

  // No automatic switch on opening/saving a historical chatbot. Its retrieval rules differ.
  if (dataSources === undefined) {
    return (
      <section className="chatbot-card chatbot-data-step">
        <p className="hint">
          Ce chatbot utilise une configuration historique. Passer aux sources unifiées remplace les
          anciennes règles de recherche (statuts, rotation et sélection de médias) par celles des
          modèles. Vérifiez les modèles, les fiches et les champs autorisés avant d’enregistrer.
        </p>
        <button
          type="button"
          className="btn"
          onClick={() =>
            onDataSourcesChange(
              legacySourcesForEditor({
                sources,
                selection,
                mediaSelection,
                modelSources,
                information: legacyInformationSources,
              }),
            )
          }
        >
          Passer aux sources unifiées
        </button>
      </section>
    );
  }

  return (
    <section className="chatbot-card chatbot-data-step">
      <ChatbotUnifiedDataSources
        value={dataSources}
        onChange={updateDataSources}
        chatLinkId={chatLinkId}
      />
      <h2>Contenus à rattacher</h2>
      <p className="hint">
        Ajoutez une fiche de n’importe quel modèle. Elle reste sans accès chatbot jusqu’à
        l’enregistrement.
      </p>
      {error !== null ? <p className="alert error">{error}</p> : null}
      <select
        aria-label="Modèle de fiche"
        value={modelKey}
        onChange={(event) => setModelKey(event.target.value)}
      >
        <option value="">Choisir un modèle</option>
        {models.map((entry) => (
          <option key={entry.id} value={entry.key}>
            {entry.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn small"
        disabled={model === undefined}
        onClick={() => setOpen(true)}
      >
        + Ajouter une fiche
      </button>
      {open && model !== undefined ? (
        <Modal title={`Nouvelle fiche — ${model.label}`} onClose={() => setOpen(false)} wide>
          <DataRecordForm
            model={model}
            schemas={Object.fromEntries(models.map((entry) => [entry.key, entry.fields]))}
            onClose={() => setOpen(false)}
            onDraftCreated={(fiche) => {
              onChange({
                records: [
                  ...value.records,
                  { id: nextDraftId(), modelKey: model.key, data: fiche.data, ficheId: fiche.id },
                ],
              });
              const current = dataSources;
              const previous = current.models[model.key];
              // An explicit addition targets this fiche; never widen a selected source to all.
              updateDataSources({
                models: {
                  ...current.models,
                  [model.key]:
                    previous?.enabled && previous.mode === "all"
                      ? previous
                      : {
                          ...previous,
                          enabled: true,
                          mode: "selected",
                          ficheIds: [
                            ...new Set([
                              ...(previous?.mode === "selected" ? previous.ficheIds : []),
                              fiche.id,
                            ]),
                          ],
                        },
                },
              });
            }}
          />
        </Modal>
      ) : null}
      {value.records.length > 0 ? (
        <ul className="chatbot-data-drafts">
          {value.records.map((item) => (
            <li key={item.id}>
              <span>
                <strong>
                  {models.find((entry) => entry.key === item.modelKey)?.label ?? item.modelKey}
                </strong>{" "}
                · {draftRecordLabel(item)}
              </span>
              <button
                type="button"
                className="btn danger ghost small"
                onClick={() => {
                  onChange({ records: value.records.filter((entry) => entry.id !== item.id) });
                  if (item.ficheId !== undefined) {
                    void fetch(`/api/fiches/${encodeURIComponent(item.ficheId)}`, {
                      method: "DELETE",
                    })
                      .then(async (response) => {
                        if (!response.ok) throw new Error("Suppression impossible");
                        const json = (await response.json()) as { deleted?: boolean };
                        if (!json.deleted) setError("La fiche a été conservée.");
                      })
                      .catch(() => setError("La fiche temporaire reste archivée."));
                  }
                  const current = dataSources?.models[item.modelKey];
                  if (
                    dataSources !== undefined &&
                    current?.mode === "selected" &&
                    item.ficheId !== undefined
                  ) {
                    updateDataSources({
                      models: {
                        ...dataSources.models,
                        [item.modelKey]: {
                          ...current,
                          ficheIds: current.ficheIds.filter((id) => id !== item.ficheId),
                        },
                      },
                    });
                  }
                }}
              >
                Retirer
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
