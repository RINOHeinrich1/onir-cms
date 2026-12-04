"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { type ChatLinkOption, loadChatLinkOptions } from "@/components/ui/chat-link-options";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";

type CategoryOption = { id: string; label: string };

export function DataBulkToolbar({ modelKey }: { modelKey: string }) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<string[]>([]);
  const [links, setLinks] = useState<ChatLinkOption[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [scopeMode, setScopeMode] = useState<"global" | "restricted" | "none">("global");
  const [chatLinkIds, setChatLinkIds] = useState<string[]>([]);
  const [addCategories, setAddCategories] = useState<string[]>([]);
  const [removeCategories, setRemoveCategories] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  useEffect(() => {
    const sync = (): void => {
      setSelected(
        [...document.querySelectorAll<HTMLInputElement>("input[data-fiche-id]:checked")]
          .map((input) => input.dataset.ficheId ?? "")
          .filter(Boolean),
      );
    };
    document.addEventListener("change", sync);
    return () => document.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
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
  }, []);

  function selectAll(): void {
    for (const input of document.querySelectorAll<HTMLInputElement>("input[data-fiche-id]")) {
      input.checked = true;
    }
    setSelected(
      [...document.querySelectorAll<HTMLInputElement>("input[data-fiche-id]")].map(
        (input) => input.dataset.ficheId ?? "",
      ),
    );
  }

  function clear(): void {
    for (const input of document.querySelectorAll<HTMLInputElement>("input[data-fiche-id]")) {
      input.checked = false;
    }
    setSelected([]);
  }

  async function apply(): Promise<void> {
    if (selected.length === 0) return;
    if (!window.confirm(`Appliquer ces modifications à ${selected.length} fiche(s) ?`)) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/fiches/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ficheIds: selected,
          scopeMode,
          chatLinkIds: scopeMode === "restricted" ? chatLinkIds : [],
          addCategoryIds: addCategories,
          removeCategoryIds: removeCategories,
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Action impossible");
      toast.success(`${selected.length} fiche(s) mise(s) à jour.`);
      clear();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Action impossible");
    } finally {
      setPending(false);
    }
  }

  if (selected.length === 0) {
    return (
      <div className="data-bulk-toolbar">
        <button type="button" className="btn ghost small" onClick={selectAll}>
          Tout sélectionner
        </button>
        <span className="hint">Sélectionnez des fiches pour les modifier en groupe.</span>
      </div>
    );
  }

  return (
    <div className="data-bulk-toolbar">
      <strong>{selected.length} sélectionnée(s)</strong>
      <button type="button" className="btn ghost small" onClick={clear} disabled={pending}>
        Annuler
      </button>
      <label>
        Portée
        <select
          value={scopeMode}
          disabled={pending}
          onChange={(event) => setScopeMode(event.target.value as typeof scopeMode)}
        >
          <option value="global">Partagée</option>
          <option value="restricted">Restreinte</option>
          <option value="none">Sans accès</option>
        </select>
      </label>
      {scopeMode === "restricted" ? (
        <select
          multiple
          value={chatLinkIds}
          disabled={pending}
          onChange={(event) =>
            setChatLinkIds([...event.target.selectedOptions].map((option) => option.value))
          }
        >
          {links.map((link) => (
            <option key={link.id} value={link.id}>
              {link.label}
            </option>
          ))}
        </select>
      ) : null}
      <label>
        Ajouter catégories
        <select
          multiple
          value={addCategories}
          disabled={pending}
          onChange={(event) =>
            setAddCategories([...event.target.selectedOptions].map((option) => option.value))
          }
        >
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Retirer catégories
        <select
          multiple
          value={removeCategories}
          disabled={pending}
          onChange={(event) =>
            setRemoveCategories([...event.target.selectedOptions].map((option) => option.value))
          }
        >
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn small" disabled={pending} onClick={() => void apply()}>
        {pending ? "Application…" : "Appliquer"}
      </button>
      <input type="hidden" value={modelKey} readOnly />
    </div>
  );
}
