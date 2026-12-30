"use client";

import { useEffect, useRef, useState } from "react";
import { UiSelect } from "@/components/ui/UiSelect";
import {
  REGISTERED_BUNDLE_V1_CODE,
  REGISTERED_BUNDLE_V1_MESSAGE,
} from "@/domain/chatbot-bundle/registered-v1";

export function BundleExportPage({
  linkId,
  label,
  canExportData,
  canExportAi,
  canExportWebhooks,
  canExportAssets = false,
  canExportTemplates = false,
}: {
  linkId: string;
  label: string | null;
  canExportData: boolean;
  canExportAi: boolean;
  canExportWebhooks: boolean;
  canExportAssets?: boolean;
  canExportTemplates?: boolean;
}) {
  const [exportKind, setExportKind] = useState<"legacy" | "project">("legacy");
  const [includeTemplatePackages, setIncludeTemplatePackages] = useState(false);
  const [includePresentationAssets, setIncludePresentationAssets] = useState(false);
  const [data, setData] = useState(false);
  const [ai, setAi] = useState(false);
  const [webhooks, setWebhooks] = useState(canExportWebhooks);
  const [selections, setSelections] = useState<{ modelRef: string; recordId: string }[]>([]);
  const [ack, setAck] = useState(false);
  const [includeRecordAssets, setIncludeRecordAssets] = useState(false);
  const [format, setFormat] = useState<"json" | "archive">("json");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const inFlight = useRef(false);
  const [models, setModels] = useState<
    {
      id: string;
      key: string;
      label: string;
      records: { id: string; label: string; requiresAssets?: boolean }[];
    }[]
  >([]);
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  useEffect(() => {
    if (!data || !canExportData) return;
    let cancelled = false;
    setLoadingData(true);
    void fetch(`/api/links/${encodeURIComponent(linkId)}/export/options`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Données indisponibles");
        const json = (await response.json()) as {
          models?: {
            id: string;
            key: string;
            label: string;
            records: { id: string; label: string }[];
          }[];
        };
        if (cancelled) return;
        setModels(json.models ?? []);
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
          setMessage(
            "Sélecteur de fiches indisponible. Désactivez puis réactivez l’option pour réessayer.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingData(false);
      });
    return () => {
      cancelled = true;
    };
  }, [data, canExportData, linkId]);
  function toggleModel(id: string, checked: boolean): void {
    setSelectedModelIds((old) =>
      checked ? [...new Set([...old, id])] : old.filter((entry) => entry !== id),
    );
    const model = models.find((entry) => entry.id === id);
    if (!checked && model !== undefined) {
      setSelections((old) => old.filter((entry) => entry.modelRef !== model.key));
    }
    setAck(false);
  }
  function toggleRecord(
    model: { id: string; key: string; label: string },
    record: { id: string; label: string; requiresAssets?: boolean },
    checked: boolean,
  ): void {
    setSelections((old) => {
      if (checked) {
        if (old.length >= 500 || old.some((entry) => entry.recordId === record.id)) return old;
        return [...old, { modelRef: model.key, recordId: record.id }];
      }
      return old.filter((entry) => entry.recordId !== record.id);
    });
    setAck(false);
  }
  const selectedNeedsAssets = selections.some((selection) =>
    models
      .find((model) => model.key === selection.modelRef)
      ?.records.some(
        (record) => record.id === selection.recordId && record.requiresAssets === true,
      ),
  );
  const assetBlocked = selectedNeedsAssets && !includeRecordAssets;
  async function download() {
    if (!ack || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    setMessage("");
    try {
      const projectExport = exportKind === "project";
      const response = await fetch(
        `/api/links/${encodeURIComponent(linkId)}/export${projectExport ? "/project" : ""}`,
        {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            acknowledgeSensitiveContent: true,
            includeRecords: data && canExportData,
            includeAiPreference: ai && canExportAi,
            includeWebhooks: webhooks && canExportWebhooks,
            includeAssets: projectExport && includePresentationAssets && canExportAssets,
            includeRecordAssets: data && canExportData && includeRecordAssets,
            includeTemplatePackages:
              projectExport &&
              includeTemplatePackages &&
              canExportTemplates &&
              format === "archive",
            transport: format,
            selections: data && canExportData ? selections : [],
          }),
        },
      );
      if (!response.ok) {
        setError(true);
        const diagnostic: unknown = await response.json().catch(() => null);
        const registeredUnsupported =
          diagnostic !== null &&
          typeof diagnostic === "object" &&
          "code" in diagnostic &&
          diagnostic.code === REGISTERED_BUNDLE_V1_CODE;
        setMessage(
          registeredUnsupported
            ? REGISTERED_BUNDLE_V1_MESSAGE
            : `Export impossible (HTTP ${response.status}).`,
        );
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download =
        exportKind === "project"
          ? format === "archive"
            ? "project.onir-project"
            : "project.onir-project.json"
          : format === "archive"
            ? "chatbot.onir-chatbot"
            : "chatbot.chatbot.json";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("Fichier préparé pour le téléchargement.");
    } catch {
      setError(true);
      setMessage("Export indisponible. Réessayez.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="chatbot-config-page">
      <div className="panel" style={{ maxWidth: 760, padding: 24, margin: "24px auto" }}>
        <div className="page-head">
          <h1>Exporter {label || "l’assistant"}</h1>
          <a href="/liens" className="btn ghost">
            Retour
          </a>
        </div>
        <p>
          Le JSON contient la configuration portable et ses références. L’archive .onir-chatbot peut
          inclure les ressources physiques autorisées.
        </p>
        <fieldset disabled={busy}>
          <legend>Contenu du bundle</legend>
          <label className="field">
            Type d’export
            <UiSelect
              value={exportKind}
              onChange={(e) => {
                setExportKind(e.target.value as "legacy" | "project");
                setAck(false);
                setMessage("");
              }}
            >
              <option value="legacy">Assistant historique (.onir-chatbot)</option>
              <option value="project">Projet portable (onir.project-bundle)</option>
            </UiSelect>
          </label>
          {exportKind === "project" ? (
            <p className="hint">
              Le projet portable réutilise la structure, les données et les accès du projet. Par
              défaut, aucune donnée métier ni fichier n’est inclus.
            </p>
          ) : null}
          <label className="field">
            Format
            <UiSelect
              value={format}
              onChange={(e) => {
                setFormat(e.target.value as "json" | "archive");
                setAck(false);
              }}
            >
              <option value="json">
                {exportKind === "project" ? "JSON projet" : "JSON portable"}
              </option>
              <option value="archive">
                {exportKind === "project"
                  ? "Archive projet (.onir-project)"
                  : "Archive .onir-chatbot"}
              </option>
            </UiSelect>
          </label>
          <label className="inbox-group-toggle">
            <input type="checkbox" checked disabled />
            <span className="inbox-group-toggle-track" aria-hidden="true" />
            <span>Configuration (incluse)</span>
          </label>
          <label className="inbox-group-toggle">
            <input
              type="checkbox"
              checked={webhooks}
              disabled={!canExportWebhooks}
              onChange={(e) => {
                setWebhooks(e.target.checked);
                setAck(false);
              }}
            />
            <span className="inbox-group-toggle-track" aria-hidden="true" />
            <span>Configuration des webhooks, sans valeurs secrètes</span>
          </label>
          <label className="inbox-group-toggle">
            <input
              type="checkbox"
              checked={ai}
              disabled={!canExportAi}
              onChange={(e) => {
                setAi(e.target.checked);
                setAck(false);
              }}
            />
            <span className="inbox-group-toggle-track" aria-hidden="true" />
            <span>Préférence IA, sans clé API</span>
          </label>
          <label className="inbox-group-toggle">
            <input
              type="checkbox"
              checked={data}
              disabled={!canExportData}
              onChange={(e) => {
                setData(e.target.checked);
                setSelections([]);
                setAck(false);
              }}
            />
            <span className="inbox-group-toggle-track" aria-hidden="true" />
            <span>Fiches explicitement sélectionnées</span>
          </label>
          <label className="inbox-group-toggle">
            <input
              type="checkbox"
              checked={includeRecordAssets}
              disabled={!canExportData || !data}
              onChange={(e) => {
                setIncludeRecordAssets(e.target.checked);
                setAck(false);
              }}
            />
            <span className="inbox-group-toggle-track" aria-hidden="true" />
            <span>Inclure les assets des fiches (images locales)</span>
          </label>
          {exportKind === "project" ? (
            <>
              <label className="inbox-group-toggle">
                <input
                  type="checkbox"
                  checked={includePresentationAssets}
                  disabled={!canExportAssets || format !== "archive"}
                  onChange={(e) => {
                    setIncludePresentationAssets(e.target.checked);
                    setAck(false);
                  }}
                />
                <span className="inbox-group-toggle-track" aria-hidden="true" />
                <span>Inclure les fichiers de présentation du template (archive)</span>
              </label>
              <label className="inbox-group-toggle">
                <input
                  type="checkbox"
                  checked={includeTemplatePackages}
                  disabled={!canExportTemplates || format !== "archive"}
                  onChange={(e) => {
                    setIncludeTemplatePackages(e.target.checked);
                    setAck(false);
                  }}
                />
                <span className="inbox-group-toggle-track" aria-hidden="true" />
                <span>Inclure les packages des modèles visuels (archive)</span>
              </label>
            </>
          ) : null}
          {assetBlocked ? (
            <p role="alert" className="alert error">
              Certaines fiches sélectionnées contiennent des images locales. Activez « Inclure les
              assets des fiches » ou utilisez l’archive .onir-chatbot.
            </p>
          ) : null}
          {data && (
            <div>
              <p>
                Sélectionnez les modèles associés à ce chatbot, puis les fiches à exporter. Une
                liste vide n’exporte aucune fiche.
              </p>
              {loadingData ? <p className="hint">Chargement des fiches locales…</p> : null}
              {!loadingData && models.length === 0 ? (
                <p className="hint">Aucun modèle ni fiche exportable n’est associé à ce chatbot.</p>
              ) : null}
              {models.map((model) => {
                const selected = selectedModelIds.includes(model.id);
                const selectedCount = selections.filter(
                  (entry) => entry.modelRef === model.key,
                ).length;
                return (
                  <fieldset key={model.id} style={{ marginBottom: 12, padding: 12 }}>
                    <label className="inbox-group-toggle">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={(event) => toggleModel(model.id, event.target.checked)}
                      />
                      <span className="inbox-group-toggle-track" aria-hidden="true" />
                      <span>
                        {model.label} <small className="hint">({model.key})</small>
                        {selected ? (
                          <strong>
                            {" "}
                            — {selectedCount}/{model.records.length}
                          </strong>
                        ) : null}
                      </span>
                    </label>
                    {selected ? (
                      <div style={{ marginTop: 10 }}>
                        <button
                          type="button"
                          className="btn ghost small"
                          onClick={() => {
                            const shouldCheck = selectedCount !== model.records.length;
                            setSelections((old) => {
                              if (!shouldCheck)
                                return old.filter((entry) => entry.modelRef !== model.key);
                              const remaining =
                                500 - old.filter((entry) => entry.modelRef !== model.key).length;
                              const chosen = model.records
                                .slice(0, Math.max(0, remaining))
                                .map((record) => ({
                                  modelRef: model.key,
                                  recordId: record.id,
                                }));
                              return [
                                ...old.filter((entry) => entry.modelRef !== model.key),
                                ...chosen,
                              ];
                            });
                            setAck(false);
                          }}
                        >
                          {selectedCount === model.records.length
                            ? "Tout désélectionner"
                            : "Tout sélectionner"}
                        </button>
                        {model.records.map((record) => (
                          <label
                            className="inbox-group-toggle"
                            key={record.id}
                            style={{ display: "flex", marginTop: 6 }}
                          >
                            <input
                              type="checkbox"
                              checked={selections.some((entry) => entry.recordId === record.id)}
                              onChange={(event) =>
                                toggleRecord(model, record, event.target.checked)
                              }
                            />
                            <span className="inbox-group-toggle-track" aria-hidden="true" />
                            <span>
                              {record.label}
                              {record.requiresAssets ? (
                                <small className="hint"> · image locale</small>
                              ) : null}
                            </span>
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </fieldset>
                );
              })}
            </div>
          )}
          <p className="hint">
            Les images locales nécessitent « Inclure les assets des fiches » ou le format archive
            .onir-chatbot.
          </p>
          <label className="inbox-group-toggle">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span className="inbox-group-toggle-track" aria-hidden="true" />
            <span>
              J’ai vérifié le contenu : les prompts et données sélectionnées peuvent contenir des
              informations confidentielles.
            </span>
          </label>
          <button
            type="button"
            className="btn primary"
            disabled={!ack || assetBlocked || selections.some((s) => !s.modelRef || !s.recordId)}
            onClick={() => void download()}
          >
            {exportKind === "project" ? "Télécharger le projet" : "Télécharger le JSON"}
          </button>
        </fieldset>
        {message && <p role={error ? "alert" : "status"}>{message}</p>}
      </div>
    </section>
  );
}
