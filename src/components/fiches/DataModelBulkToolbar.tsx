"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { RoundCheckbox } from "@/components/ui/RoundCheckbox";

export function DataModelBulkToolbar() {
  const router = useRouter();
  const [selectionMode, setSelectionMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function sync(): void {
    const inputs = [...document.querySelectorAll<HTMLInputElement>("input[data-model-id]")];
    setTotal(inputs.length);
    setSelected([
      ...new Set(
        inputs.filter((input) => input.checked).map((input) => input.dataset.modelId ?? ""),
      ),
    ]);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: sync reads only DOM state
  useEffect(() => {
    sync();
    document.addEventListener("change", sync);
    return () => document.removeEventListener("change", sync);
  }, []);

  function setMode(next: boolean): void {
    setSelectionMode(next);
    document.querySelector(".data-page")?.classList.toggle("is-selecting", next);
    if (!next) {
      for (const input of document.querySelectorAll<HTMLInputElement>("input[data-model-id]")) {
        input.checked = false;
      }
      setSelected([]);
      setMessage(null);
    }
  }

  function toggleAll(checked: boolean): void {
    for (const input of document.querySelectorAll<HTMLInputElement>("input[data-model-id]")) {
      input.checked = checked;
    }
    sync();
  }

  async function removeSelection(): Promise<void> {
    if (selected.length === 0) return;
    if (
      !window.confirm(
        `Supprimer ${selected.length} modèle(s) sélectionné(s) ? Cette action est définitive et supprime leurs versions.`,
      )
    )
      return;
    setPending(true);
    setMessage(null);
    try {
      const response = await fetch("/api/fiches-collecte/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selected }),
      });
      const json = (await response.json().catch(() => ({}))) as {
        deleted?: number;
        failed?: { error?: string }[];
        error?: string;
      };
      if (!response.ok) throw new Error(json.error ?? "Suppression impossible");
      const failed = json.failed ?? [];
      setMessage(
        failed.length === 0
          ? "Modèles supprimés."
          : `${json.deleted ?? 0} supprimé(s), ${failed.length} échec(s) : ${failed
              .map((entry) => entry.error)
              .filter(Boolean)
              .join(" ; ")}`,
      );
      toggleAll(false);
      router.refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Suppression impossible");
    } finally {
      setPending(false);
    }
  }

  const allSelected = total > 0 && selected.length === total;
  const partial = selected.length > 0 && selected.length < total;

  return (
    <div className="data-model-selection">
      <div className="list-filters links-toolbar" style={{ marginBottom: 12 }}>
        <button
          type="button"
          className="btn ghost small links-select-toggle"
          aria-pressed={selectionMode}
          onClick={() => setMode(!selectionMode)}
        >
          {selectionMode ? "Terminer" : "Sélectionner"}
        </button>
      </div>
      {selectionMode ? (
        <div className="links-selection-toolbar">
          <RoundCheckbox
            checked={allSelected}
            indeterminate={partial}
            disabled={total === 0}
            onChange={toggleAll}
            ariaLabel={allSelected ? "Tout désélectionner" : "Tout sélectionner"}
          >
            {allSelected ? "Tout désélectionner" : "Tout sélectionner"}
            <span className="connaissance-select-count">({total})</span>
          </RoundCheckbox>
          <span className="hint">Sélectionnez les modèles à supprimer.</span>
        </div>
      ) : null}
      {selected.length > 0 ? (
        <div className="links-bulk-bar" role="status">
          <strong>{selected.length} modèle(s) sélectionné(s)</strong>
          <button
            type="button"
            className="btn danger small"
            disabled={pending}
            onClick={() => void removeSelection()}
          >
            {pending ? "Suppression…" : "Supprimer la sélection"}
          </button>
        </div>
      ) : null}
      {message ? <p className="hint">{message}</p> : null}
    </div>
  );
}
