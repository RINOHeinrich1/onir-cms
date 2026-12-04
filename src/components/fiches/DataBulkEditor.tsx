"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { type ChatLinkOption, loadChatLinkOptions } from "@/components/ui/chat-link-options";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { BULK_STORAGE_PREFIX } from "./DataBulkToolbar";

type CategoryOption = { id: string; label: string };
type CategoryAction = "none" | "add" | "remove";

export function DataBulkEditor({ model }: { model: FicheCollecteDto }) {
  const router = useRouter();
  const toast = useToast();
  const [ids, setIds] = useState<string[] | null>(null);
  const [links, setLinks] = useState<ChatLinkOption[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [scopeMode, setScopeMode] = useState<"global" | "restricted" | "none">("global");
  const [chatLinkIds, setChatLinkIds] = useState<string[]>([]);
  const [categoryActions, setCategoryActions] = useState<Record<string, CategoryAction>>({});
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
    void Promise.all([
      loadChatLinkOptions(),
      fetch("/api/categories", { cache: "no-store" }).then(async (response) =>
        response.ok ? ((await response.json()) as { categories?: CategoryOption[] }) : {},
      ),
    ])
      .then(([linkOptions, categoryJson]) => {
        setLinks(linkOptions);
        setCategories(categoryJson.categories ?? []);
      })
      .catch(() => setError("Impossible de charger les options."));
  }, [model.key]);

  async function apply(): Promise<void> {
    if (ids === null || ids.length === 0) return;
    if (!window.confirm(`Appliquer ces modifications à ${ids.length} fiche(s) ?`)) return;
    setPending(true);
    setError(null);
    try {
      const addCategoryIds = Object.entries(categoryActions)
        .filter(([, action]) => action === "add")
        .map(([id]) => id);
      const removeCategoryIds = Object.entries(categoryActions)
        .filter(([, action]) => action === "remove")
        .map(([id]) => id);
      const response = await fetch("/api/fiches/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ficheIds: ids,
          scopeMode,
          chatLinkIds: scopeMode === "restricted" ? chatLinkIds : [],
          addCategoryIds,
          removeCategoryIds,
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
          <select
            value={scopeMode}
            disabled={pending}
            onChange={(event) => setScopeMode(event.target.value as typeof scopeMode)}
          >
            <option value="global">Partagée avec tous les chatbots</option>
            <option value="restricted">Restreinte à certains chatbots</option>
            <option value="none">Sans accès chatbot</option>
          </select>
        </label>
        {scopeMode === "restricted" ? (
          <fieldset className="field">
            <legend>Chatbots autorisés *</legend>
            {links.map((link) => (
              <label key={link.id} className="check">
                <input
                  type="checkbox"
                  checked={chatLinkIds.includes(link.id)}
                  disabled={pending}
                  onChange={() =>
                    setChatLinkIds((current) =>
                      current.includes(link.id)
                        ? current.filter((id) => id !== link.id)
                        : [...current, link.id],
                    )
                  }
                />{" "}
                {link.label}
              </label>
            ))}
          </fieldset>
        ) : null}
      </section>

      <section className="card data-bulk-section">
        <h2>Catégories</h2>
        <p className="hint">Ajoutez ou retirez des catégories sans toucher aux autres.</p>
        {categories.length === 0 ? (
          <p className="hint">Aucune catégorie disponible.</p>
        ) : (
          <div className="data-bulk-categories">
            {categories.map((category) => (
              <label className="field" key={category.id}>
                {category.label}
                <select
                  value={categoryActions[category.id] ?? "none"}
                  disabled={pending}
                  onChange={(event) =>
                    setCategoryActions((current) => ({
                      ...current,
                      [category.id]: event.target.value as CategoryAction,
                    }))
                  }
                >
                  <option value="none">Ne rien faire</option>
                  <option value="add">Ajouter</option>
                  <option value="remove">Retirer</option>
                </select>
              </label>
            ))}
          </div>
        )}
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
