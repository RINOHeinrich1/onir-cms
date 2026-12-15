"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { ChatLinkPicker } from "@/components/links/ChatLinkPicker";
import { type ChatLinkOption, loadChatLinkOptions } from "@/components/ui/chat-link-options";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import { BULK_STORAGE_PREFIX } from "./DataBulkToolbar";

export function DataBulkEditor({ model }: { model: FicheCollecteDto }) {
  const router = useRouter();
  const toast = useToast();
  const [ids, setIds] = useState<string[] | null>(null);
  const [links, setLinks] = useState<ChatLinkOption[]>([]);
  const [scopeMode, setScopeMode] = useState<"global" | "restricted" | "none">("global");
  const [chatLinkIds, setChatLinkIds] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  useEffect(() => {
    const raw = sessionStorage.getItem(`${BULK_STORAGE_PREFIX}${model.key}`);
    if (raw === null) {
      setIds([]);
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      setIds(
        Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [],
      );
    } catch {
      setIds([]);
    }
    void loadChatLinkOptions()
      .then(setLinks)
      .catch(() => setError("Impossible de charger les options."));
  }, [model.key]);

  async function apply(): Promise<void> {
    if (ids === null || ids.length === 0) return;
    if (!window.confirm(`Appliquer ces modifications à ${ids.length} fiche(s) ?`)) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/fiches/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ficheIds: ids,
          scopeMode,
          chatLinkIds: scopeMode === "restricted" ? chatLinkIds : [],
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Action impossible");
      sessionStorage.removeItem(`${BULK_STORAGE_PREFIX}${model.key}`);
      toast.success(`${ids.length} fiche(s) mise(s) à jour.`);
      router.push(`/donnees/${encodeURIComponent(model.key)}`);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Action impossible");
    } finally {
      setPending(false);
    }
  }

  if (ids === null) {
    return <p className="hint">Chargement de la sélection…</p>;
  }
  if (ids.length === 0) {
    return (
      <div className="empty-state">
        <strong>Aucune fiche sélectionnée.</strong>
        <a className="btn ghost small" href={`/donnees/${encodeURIComponent(model.key)}`}>
          Retour aux fiches
        </a>
      </div>
    );
  }

  return (
    <div className="data-bulk-editor">
      <div className="page-head">
        <div>
          <span className="eyebrow">{model.label}</span>
          <h1 className="text-title">Modifier {ids.length} fiche(s)</h1>
          <p className="muted-text">Les modifications seront appliquées à toute la sélection.</p>
        </div>
        <a className="btn ghost small" href={`/donnees/${encodeURIComponent(model.key)}`}>
          ← Retour
        </a>
      </div>

      <section className="card data-bulk-section">
        <h2>Portée</h2>
        <p className="hint">Remplace la portée actuelle des fiches sélectionnées.</p>
        <label className="field">
          Permission
          <UiSelect
            value={scopeMode}
            disabled={pending}
            onChange={(event) => setScopeMode(event.target.value as typeof scopeMode)}
          >
            <option value="global">Partagée avec tous les chatbots</option>
            <option value="restricted">Restreinte à certains chatbots</option>
            <option value="none">Sans accès chatbot</option>
          </UiSelect>
        </label>
        {scopeMode === "restricted" ? (
          <div className="field">
            <span>Chatbots autorisés *</span>
            <ChatLinkPicker
              options={links}
              value={chatLinkIds}
              onChange={setChatLinkIds}
              disabled={pending}
            />
          </div>
        ) : null}
      </section>

      <div className="data-bulk-submit">
        <a className="btn ghost small" href={`/donnees/${encodeURIComponent(model.key)}`}>
          Annuler
        </a>
        <button type="button" className="btn small" disabled={pending} onClick={() => void apply()}>
          {pending ? "Application…" : "Appliquer les modifications"}
        </button>
      </div>
    </div>
  );
}
