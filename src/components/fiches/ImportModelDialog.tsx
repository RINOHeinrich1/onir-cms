"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";

type Preview = {
  dryRun: boolean;
  rootKey: string;
  warnings?: string[];
  models: Array<{ key: string; label: string; exists: boolean }>;
};

export function ImportModelDialog() {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [bundle, setBundle] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useToastOnMessage(error);

  async function choose(file: File): Promise<void> {
    setError(null);
    setPreview(null);
    setBundle(null);
    try {
      const value = JSON.parse(await file.text()) as unknown;
      const response = await fetch("/api/fiches-collecte/import?dryRun=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
      });
      const json = (await response.json()) as Preview & { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Bundle invalide");
      setBundle(value);
      setPreview(json);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Bundle invalide");
    }
  }

  async function importNow(): Promise<void> {
    if (bundle === null || preview === null) return;
    if (!window.confirm(`Importer ${preview.models.length} modèle(s) de fiches ?`)) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/fiches-collecte/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bundle),
      });
      const json = (await response.json()) as { rootKey?: string; error?: string };
      if (!response.ok) throw new Error(json.error ?? "Import impossible");
      toast.success("Modèle importé.");
      setOpen(false);
      router.push(`/donnees/${encodeURIComponent(json.rootKey ?? preview.rootKey)}`);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Import impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button type="button" className="btn ghost small" onClick={() => setOpen(true)}>
        Importer un modèle
      </button>
      {open ? (
        <Modal title="Importer un modèle de fiches" onClose={() => setOpen(false)} wide>
          <div className="form">
            {error === null ? null : <p className="alert error">{error}</p>}
            <label className="field">
              Fichier JSON
              <input
                type="file"
                accept="application/json,.json"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file !== undefined) void choose(file);
                }}
              />
            </label>
            {preview === null ? null : (
              <section className="card">
                <h3>Modèles du bundle</h3>
                <ul>
                  {preview.models.map((model) => (
                    <li key={model.key}>
                      <strong>{model.label}</strong> — {model.key}
                      {model.exists ? " (conflit)" : ""}
                    </li>
                  ))}
                </ul>
                {preview.warnings?.map((warning) => (
                  <p className="hint" key={warning}>
                    {warning}
                  </p>
                ))}
                {preview.models.some((model) => model.exists) ? (
                  <p className="alert error">
                    Import refusé : une ou plusieurs clés existent déjà.
                  </p>
                ) : null}
              </section>
            )}
            <div className="actions">
              <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>
                Annuler
              </button>
              <button
                type="button"
                className="btn small"
                disabled={
                  pending || preview === null || preview.models.some((model) => model.exists)
                }
                onClick={() => void importNow()}
              >
                {pending ? "Import…" : "Importer"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
