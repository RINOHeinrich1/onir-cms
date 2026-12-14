"use client";

import { useEffect, useRef, useState } from "react";

export function BundleExportPage({
  linkId,
  label,
  canExportData,
  canExportAi,
  canExportWebhooks,
}: {
  linkId: string;
  label: string | null;
  canExportData: boolean;
  canExportAi: boolean;
  canExportWebhooks: boolean;
}) {
  const [data, setData] = useState(false);
  const [ai, setAi] = useState(false);
  const [webhooks, setWebhooks] = useState(canExportWebhooks);
  const [selections, setSelections] = useState<{ modelRef: string; recordId: string }[]>([]);
  const [ack, setAck] = useState(false);
  const [format, setFormat] = useState<"json" | "archive">("json");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const inFlight = useRef(false);
  const [models, setModels] = useState<
    { id: string; key: string; label: string; records: { id: string; label: string }[] }[]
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
    record: { id: string; label: string },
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
  function recordLabel(selection: { modelRef: string; recordId: string }): {
    model: string;
    record: string;
  } {
    const model = models.find((entry) => entry.key === selection.modelRef);
    const record = model?.records.find((entry) => entry.id === selection.recordId);
    return { model: model?.label ?? selection.modelRef, record: record?.label ?? "Fiche" };
  }
  async function download() {
    if (!ack || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    setMessage("");
    try {
      const response = await fetch(`/api/links/${encodeURIComponent(linkId)}/export`, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          acknowledgeSensitiveContent: true,
          includeRecords: data && canExportData,
          includeAiPreference: ai && canExportAi,
          includeWebhooks: webhooks && canExportWebhooks,
          includeAssets: false,
          includeRecordAssets: false,
          includeTemplatePackages: false,
          transport: format,
          selections: data && canExportData ? selections : [],
        }),
      });
      if (!response.ok) {
        setError(true);
        setMessage(`Export impossible (HTTP ${response.status}).`);
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = format === "archive" ? "chatbot.onir-chatbot" : "chatbot.chatbot.json";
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
            Format
            <select
              value={format}
              onChange={(e) => {
                setFormat(e.target.value as "json" | "archive");
                setAck(false);
              }}
            >
              <option value="json">JSON portable</option>
              <option value="archive">Archive .onir-chatbot</option>
            </select>
          </label>
          <label className="field">
            <input type="checkbox" checked disabled /> Configuration (incluse)
          </label>
          <label className="field">
            <input
              type="checkbox"
              checked={webhooks}
              disabled={!canExportWebhooks}
              onChange={(e) => {
                setWebhooks(e.target.checked);
                setAck(false);
              }}
            />{" "}
            Configuration des webhooks, sans valeurs secrètes
          </label>
          <label className="field">
            <input
              type="checkbox"
              checked={ai}
              disabled={!canExportAi}
              onChange={(e) => {
                setAi(e.target.checked);
                setAck(false);
              }}
            />{" "}
            Préférence IA, sans clé API
          </label>
          <label className="field">
            <input
              type="checkbox"
              checked={data}
              disabled={!canExportData}
              onChange={(e) => {
                setData(e.target.checked);
                setSelections([]);
                setAck(false);
              }}
            />{" "}
            Fiches explicitement sélectionnées
          </label>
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
                    <label className="field" style={{ marginBottom: 6 }}>
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={(event) => toggleModel(model.id, event.target.checked)}
                      />
                      {model.label} <span className="hint">({model.key})</span>
                    </label>
                    {selected ? (
                      <div>
                        <p className="hint">
                          {selectedCount}/{model.records.length} fiche(s) sélectionnée(s)
                          {" · "}
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() => {
                              const full =
                                model.records.length +
                                selections.filter((entry) => entry.modelRef !== model.key).length;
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
                        </p>
                        {model.records.map((record) => (
                          <label className="field" key={record.id} style={{ marginBottom: 4 }}>
                            <input
                              type="checkbox"
                              checked={selections.some((entry) => entry.recordId === record.id)}
                              onChange={(event) =>
                                toggleRecord(model, record, event.target.checked)
                              }
                            />
                            {record.label}
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </fieldset>
                );
              })}
              {selections.length > 0 ? (
                <div>
                  <h3>Fiches sélectionnées ({selections.length})</h3>
                  <ul>
                    {selections.map((selection) => {
                      const labels = recordLabel(selection);
                      return (
                        <li key={`${selection.modelRef}:${selection.recordId}`}>
                          <strong>{labels.model}</strong> — {labels.record}{" "}
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() => {
                              setSelections((old) =>
                                old.filter((entry) => entry.recordId !== selection.recordId),
                              );
                              setAck(false);
                            }}
                          >
                            Retirer
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
            </div>
          )}
          <p className="hint">
            Fichiers associés, packages et archive autonome : non disponibles dans B05. Une
            dépendance physique peut empêcher le transport JSON.
          </p>
          <label className="field">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> J’ai
            vérifié le contenu : les prompts et données sélectionnées peuvent contenir des
            informations confidentielles.
          </label>
          <button
            type="button"
            className="btn primary"
            disabled={!ack || selections.some((s) => !s.modelRef || !s.recordId)}
            onClick={() => void download()}
          >
            Télécharger le JSON
          </button>
        </fieldset>
        {message && <p role={error ? "alert" : "status"}>{message}</p>}
      </div>
    </section>
  );
}
