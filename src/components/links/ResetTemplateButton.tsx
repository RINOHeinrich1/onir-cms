"use client";

import { useState } from "react";
import styles from "./ResetTemplateButton.module.css";

export function ResetTemplateButton({
  linkId,
  surface,
  sessionId,
  inline = false,
}: {
  linkId: string;
  surface: "page" | "widget";
  sessionId?: string | null;
  inline?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const reset = async (): Promise<void> => {
    if (
      !window.confirm(
        "Réinitialiser tous les paramètres du template aux valeurs par défaut ? Cette action annule les modifications d’affichage en cours.",
      )
    )
      return;
    setBusy(true);
    try {
      const response = await fetch(`/api/links/${linkId}/visual-template/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          surface,
          ...(sessionId === undefined || sessionId === null ? {} : { sessionId }),
        }),
      });
      if (!response.ok) throw new Error("Réinitialisation impossible");
      window.location.reload();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Réinitialisation impossible");
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={inline ? styles.inlineButton : styles.button}
      disabled={busy}
      onClick={() => void reset()}
    >
      {busy ? "Réinitialisation…" : "Réinitialiser le template"}
    </button>
  );
}
