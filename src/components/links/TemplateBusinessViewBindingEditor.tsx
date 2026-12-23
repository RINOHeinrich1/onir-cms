"use client";

import { useEffect, useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import type { TemplateDataContract } from "@/domain/data-contracts";

type AttachmentOption = {
  id: string;
  viewTitle: string;
  viewQuestion: string;
  projectName: string;
  surfaces: string[];
  enabled: boolean;
  contractStatus: "compatible" | "needs_validation" | "incompatible";
};
export function TemplateBusinessViewBindingEditor({
  templateId,
  templateVersion,
  contract,
  linkId,
  surface,
}: {
  templateId: string;
  templateVersion: string;
  contract: TemplateDataContract;
  linkId: string;
  surface: "page" | "widget" | "chat";
}) {
  const toast = useToast();
  const [items, setItems] = useState<AttachmentOption[]>([]);
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  useEffect(() => {
    void fetch(`/api/links/${linkId}/business-view-attachments`, { cache: "no-store" })
      .then(async (r) => (r.ok ? r.json() : { views: [] }))
      .then((j: { views?: AttachmentOption[] }) => setItems(j.views ?? []));
  }, [linkId]);
  const compatible = items.filter(
    (item) =>
      item.enabled &&
      item.contractStatus === "compatible" &&
      (surface === "chat" || item.surfaces.includes(surface)),
  );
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
      {compatible.length === 0 ? (
        <span className="hint">
          Aucune vue métier compatible sur cette surface. Vérifiez les attachements du projet IA.
        </span>
      ) : null}
      {error !== null ? <p className="alert error">{error}</p> : null}
      <div>
        <button
          type="button"
          className="btn small"
          disabled={pending || compatible.length === 0}
          onClick={() => void publish()}
        >
          {pending ? "Publication…" : "Publier le binding"}
        </button>
      </div>
    </div>
  );
}
