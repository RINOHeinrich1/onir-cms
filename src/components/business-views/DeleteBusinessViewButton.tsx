"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { useToast } from "@/components/ui/ToastProvider";

export function DeleteBusinessViewButton({ viewId, title }: { viewId: string; title: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/business-views/${viewId}`, { method: "DELETE" });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Suppression impossible");
      setOpen(false);
      toast.success("Vue métier supprimée.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Suppression impossible");
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button type="button" className="data-model-menu-danger" onClick={() => setOpen(true)}>
        Supprimer
      </button>
      {open ? (
        <ConfirmModal
          title="Supprimer la vue métier"
          message={`Supprimer définitivement « ${title} » ? Cette action est irréversible.`}
          pending={pending}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
