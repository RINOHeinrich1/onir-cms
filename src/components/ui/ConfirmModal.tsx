"use client";

import { Modal } from "@/components/ui/Modal";

export function ConfirmModal({
  title,
  message,
  confirmLabel = "Supprimer",
  pending = false,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  pending?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose} dismissible={!pending}>
      <div style={{ display: "grid", gap: "1rem" }}>
        <p style={{ margin: 0 }}>{message}</p>
        {error ? <p className="alert error">{error}</p> : null}
        <div className="tools" style={{ justifyContent: "flex-end", margin: 0 }}>
          <button type="button" className="btn ghost small" disabled={pending} onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="btn danger small" disabled={pending} onClick={onConfirm}>
            {pending ? "Suppression…" : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
