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
  const [models, setModels] = useState<{ id: string; key: string; label: string }[]>([]);
  const [records, setRecords] = useState<{ id: string; ficheCollecteId: string; label: string }[]>(
    [],
  );
  const [modelId, setModelId] = useState("");
  const [recordId, setRecordId] = useState("");
  const [loadingData, setLoadingData] = useState(false);
  useEffect(() => {
    if (!data || !canExportData) return;
    let cancelled = false;
    setLoadingData(true);
    void Promise.all([
      fetch("/api/fiches-collecte", { cache: "no-store" }),
      fetch("/api/fiches?filtre=toutes", { cache: "no-store" }),
    ])
      .then(async ([modelsResponse, recordsResponse]) => {
        if (!modelsResponse.ok || !recordsResponse.ok) throw new Error("Données indisponibles");
        const modelJson = (await modelsResponse.json()) as {
          fiches?: { id: string; key: string; label: string }[];
        };
        const recordJson = (await recordsResponse.json()) as {
          fiches?: { id: string; ficheCollecteId: string; data?: Record<string, unknown> }[];
        };
        if (cancelled) return;
        setModels(modelJson.fiches ?? []);
        setRecords(
          (recordJson.fiches ?? []).map((row) => ({
            id: row.id,
            ficheCollecteId: row.ficheCollecteId,
            label: String(row.data?.nom ?? row.data?.label ?? row.id),
          })),
        );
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
  }, [data, canExportData]);
  const availableRecords = records.filter(
    (record) =>
      record.ficheCollecteId === modelId &&
      !selections.some((selection) => selection.recordId === record.id),
  );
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
                Sélectionnez explicitement les fiches autorisées. Aucune sélection automatique. Une
                liste vide n’exporte aucune fiche.
              </p>
              {loadingData ? <p className="hint">Chargement des fiches locales…</p> : null}
              <label className="field">
                Modèle
                <select
                  value={modelId}
                  onChange={(e) => {
                    setModelId(e.target.value);
                    setRecordId("");
                  }}
                >
                  <option value="">Choisir un modèle…</option>
                  {models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label} ({model.key})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Fiche locale
                <select
                  value={recordId}
                  disabled={!modelId}
                  onChange={(e) => setRecordId(e.target.value)}
                >
                  <option value="">Choisir une fiche…</option>
                  {availableRecords.map((record) => (
                    <option key={record.id} value={record.id}>
                      {record.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="btn ghost small"
                type="button"
                disabled={!modelId || !recordId || selections.length >= 500}
                onClick={() => {
                  const model = models.find((entry) => entry.id === modelId);
                  if (!model) return;
                  setSelections((old) => [...old, { modelRef: model.key, recordId }]);
                  setRecordId("");
                  setAck(false);
                }}
              >
                Ajouter la fiche sélectionnée
              </button>
              <ul>
                {selections.map((selection) => (
                  <li key={`${selection.modelRef}:${selection.recordId}`}>
                    <code>{selection.modelRef}</code> — <code>{selection.recordId}</code>{" "}
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={() => {
                        setSelections((old) =>
                          old.filter(
                            (entry) =>
                              entry.recordId !== selection.recordId ||
                              entry.modelRef !== selection.modelRef,
                          ),
                        );
                        setAck(false);
                      }}
                    >
                      Retirer
                    </button>
                  </li>
                ))}
              </ul>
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
