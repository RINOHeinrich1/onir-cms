"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export const BULK_STORAGE_PREFIX = "onir:data-bulk:";

export function DataBulkToolbar({ modelKey }: { modelKey: string }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);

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

  function openEditor(): void {
    if (selected.length === 0) return;
    sessionStorage.setItem(`${BULK_STORAGE_PREFIX}${modelKey}`, JSON.stringify(selected));
    router.push(`/donnees/${encodeURIComponent(modelKey)}/modifier`);
  }

  if (selected.length === 0) {
    return (
      <div className="data-bulk-toolbar is-idle">
        <button type="button" className="btn ghost small" onClick={selectAll}>
          Tout sélectionner
        </button>
        <span className="hint">Sélectionnez des fiches pour les modifier en groupe.</span>
      </div>
    );
  }

  return (
    <div className="data-bulk-toolbar">
      <strong>{selected.length} fiche(s) sélectionnée(s)</strong>
      <button type="button" className="btn ghost small" onClick={clear}>
        Annuler
      </button>
      <button type="button" className="btn small" onClick={openEditor}>
        Modifier la sélection
      </button>
    </div>
  );
}
