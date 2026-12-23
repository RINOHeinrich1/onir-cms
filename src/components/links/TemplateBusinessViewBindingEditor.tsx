"use client";

import { useEffect, useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import type { TemplateDataContract } from "@/domain/data-contracts";

type AttachmentOption = {
  id: string;
  viewTitle: string;
  viewQuestion: string;
  exposedColumns: string[];
  contractVersion: number;
  projectName: string;
  surfaces: string[];
  enabled: boolean;
  contractStatus: "compatible" | "needs_validation" | "incompatible";
};
export function TemplateBusinessViewBindingEditor({
  initialId = "",
  templateId,
  templateVersion,
  contract,
  linkId,
  surface,
}: {
  initialId?: string;
  templateId: string;
  templateVersion: string;
  contract: TemplateDataContract;
  linkId: string;
  surface: "page" | "widget" | "chat";
}) {
  const toast = useToast();
  const [items, setItems] = useState<AttachmentOption[]>([]);
  const [selected, setSelected] = useState(initialId);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    void fetch(`/api/links/${linkId}/business-view-attachments`, {
      cache: "no-store",
      signal: abort.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const json = (await r.json()) as { views: AttachmentOption[] };
        if (!abort.signal.aborted) setItems(json.views);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError("Chargement des vues impossible.");
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [linkId]);
  const compatible = items.filter(
    (item) =>
      item.enabled && item.contractStatus === "compatible" && item.surfaces.includes(surface),
  );
  const preview = compatible.find((item) => item.id === selected);
  async function publish(): Promise<void> {
    if (selected === "") {
      setError("Sélectionnez une vue métier attachée.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const r = await fetch(`/api/visual-templates/${templateId}/fiche-data-bindings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "business_view",
          version: templateVersion,
          contractKey: contract.key,
          linkId,
          surface,
          attachmentId: selected,
        }),
      });
      const j = (await r.json()) as { error?: string };
      if (!r.ok) {
        setError(j.error ?? "Publication impossible.");
        return;
      }
      toast.success("Binding vue métier publié.");
    } catch {
      setError("Erreur réseau, veuillez réessayer.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div
      className="card"
      style={{ padding: "0.75rem", display: "grid", gap: "0.5rem", marginBottom: "0.75rem" }}
    >
      <strong>{contract.label}</strong>
      <span className="hint">Source : Vue métier</span>
      <UiSelect
        value={selected}
        aria-label={`Vue métier pour ${contract.label}`}
        onChange={(e) => setSelected(e.target.value)}
      >
        <option value="">Sélectionner une vue métier attachée…</option>
        {compatible.map((item) => (
          <option key={item.id} value={item.id}>
            {item.viewTitle} — {item.projectName}
          </option>
        ))}
      </UiSelect>
      <div role="status" aria-live="polite">
        {loading ? (
          "Chargement des vues…"
        ) : preview ? (
          <>
            <strong>
              {preview.viewTitle} · v{preview.contractVersion}
            </strong>
            <p>{preview.viewQuestion}</p>
            <p>Colonnes visibles — {preview.exposedColumns.join(", ")}</p>
          </>
        ) : selected ? (
          "La vue publiée est indisponible ou à revalider."
        ) : null}
      </div>
      {!loading && !error && compatible.length === 0 ? (
        <span className="hint">
          Aucune vue métier compatible sur cette surface. Vérifiez les attachements du projet IA.
        </span>
      ) : null}
      {error !== null ? (
        <p role="alert" className="alert error">
          {error}
        </p>
      ) : null}
      <div>
        <button
          type="button"
          className="btn small"
          disabled={pending || loading || !preview}
          onClick={() => void publish()}
        >
          {pending ? "Publication…" : "Publier le binding"}
        </button>
      </div>
    </div>
  );
}
