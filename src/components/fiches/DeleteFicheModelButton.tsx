"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";

export function DeleteFicheModelButton({ modelId, label }: { modelId: string; label: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  async function remove(): Promise<void> {
    if (
      !window.confirm(
        `Supprimer le modèle « ${label} » ? Cette action est définitive et supprime ses versions.`,
      )
    ) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/fiches-collecte/${modelId}`, { method: "DELETE" });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Suppression impossible");
      toast.success("Modèle supprimé.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Suppression impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      className="data-model-menu-danger"
      disabled={pending}
      onClick={() => void remove()}
    >
      {pending ? "Suppression…" : "Supprimer"}
    </button>
  );
}
