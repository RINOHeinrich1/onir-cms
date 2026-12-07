"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function FicheArchiveButton({ id, archived }: { id: string; archived: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function toggle(): Promise<void> {
    setPending(true);
    try {
      const response = await fetch(`/api/fiches/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archivee: !archived }),
      });
      if (!response.ok) throw new Error("Archivage impossible");
      router.refresh();
    } finally {
      setPending(false);
    }
  }
  return (
    <button
      type="button"
      className="btn ghost small"
      disabled={pending}
      onClick={() => void toggle()}
    >
      {archived ? "Désarchiver" : "Archiver"}
    </button>
  );
}
