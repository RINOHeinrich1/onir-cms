"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";

type Option = { id: string; label: string; description: string };

export function FicheClassificationPanel({
  ficheId,
  classes,
  currentClassId,
  canWrite,
}: {
  ficheId: string;
  classes: readonly Option[];
  currentClassId: string | null;
  canWrite: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState(currentClassId ?? "");
  const [newLabel, setNewLabel] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const current = classes.find((entry) => entry.id === currentClassId) ?? null;

  async function run(classId?: string, createLabel?: string): Promise<void> {
    setPending(true);
    setError(null);
    try {
      let targetId = classId ?? "";
      if (createLabel !== undefined) {
        const classResponse = await fetch("/api/classification-classes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label: createLabel }),
        });
        const classJson = (await classResponse.json()) as { classe?: Option; error?: string };
        if (!classResponse.ok || classJson.classe === undefined) {
          throw new Error(classJson.error ?? "Création de classe impossible");
        }
        targetId = classJson.classe.id;
      }
      const response = await fetch(`/api/fiches/${ficheId}/classify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(targetId === "" ? {} : { classId: targetId }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Classification impossible");
      toast.success(targetId === "" ? "Fiche classée par l’IA." : "Classe enregistrée.");
      setNewLabel("");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Classification impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card" style={{ marginTop: "1.5rem" }}>
      <h4>Classe</h4>
      <p className="hint">Champ classe Search V4 : une seule classe courte et unique par fiche.</p>
      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center" }}>
        <span className={`badge ${current === null ? "muted" : ""}`}>
          {current?.label ?? "Non classée"}
        </span>
        {canWrite ? (
          <>
            <select
              aria-label="Choisir une classe"
              value={selected}
              disabled={pending}
              onChange={(event) => setSelected(event.target.value)}
            >
              <option value="">— choisir —</option>
              {classes.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn small"
              disabled={pending || selected === ""}
              onClick={() => void run(selected)}
            >
              Changer la classe
            </button>
            <button
              type="button"
              className="btn ghost small"
              disabled={pending}
              onClick={() => void run()}
            >
              Reclasser avec l’IA
            </button>
            <input
              aria-label="Nouvelle classe"
              placeholder="Nouvelle classe…"
              value={newLabel}
              disabled={pending}
              onChange={(event) => setNewLabel(event.target.value)}
            />
            <button
              type="button"
              className="btn ghost small"
              disabled={pending || newLabel.trim() === ""}
              onClick={() => void run(undefined, newLabel.trim())}
            >
              Créer et classer
            </button>
          </>
        ) : null}
      </div>
      {current?.description ? <p className="hint">{current.description}</p> : null}
    </section>
  );
}
