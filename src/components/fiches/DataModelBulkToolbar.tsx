"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export function DataModelBulkToolbar() {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const sync = (): void => {
      setSelected([
        ...new Set(
          [...document.querySelectorAll<HTMLInputElement>("input[data-model-id]:checked")]
            .map((input) => input.dataset.modelId ?? "")
            .filter(Boolean),
        ),
      ]);
    };
    document.addEventListener("change", sync);
    return () => document.removeEventListener("change", sync);
  }, []);

  function selectAll(): void {
    for (const input of document.querySelectorAll<HTMLInputElement>("input[data-model-id]")) {
      input.checked = true;
    }
    setSelected([
      ...new Set(
        [...document.querySelectorAll<HTMLInputElement>("input[data-model-id]")]
          .map((input) => input.dataset.modelId ?? "")
          .filter(Boolean),
      ),
    ]);
  }

  function clear(): void {
    for (const input of document.querySelectorAll<HTMLInputElement>("input[data-model-id]")) {
      input.checked = false;
    }
    setSelected([]);
    setMessage(null);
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
      clear();
      router.refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Suppression impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="data-bulk-toolbar">
      {selected.length === 0 ? (
        <>
          <button type="button" className="btn ghost small" onClick={selectAll}>
            Tout sélectionner
          </button>
          <span className="hint">Sélectionnez des modèles pour agir en groupe.</span>
        </>
      ) : (
        <>
          <strong>{selected.length} modèle(s) sélectionné(s)</strong>
          <button type="button" className="btn ghost small" onClick={clear}>
            Annuler
          </button>
          <button
            type="button"
            className="btn small"
            disabled={pending}
            onClick={() => void removeSelection()}
          >
            {pending ? "Suppression…" : "Supprimer la sélection"}
          </button>
        </>
      )}
      {message ? <span className="hint">{message}</span> : null}
    </div>
  );
}
