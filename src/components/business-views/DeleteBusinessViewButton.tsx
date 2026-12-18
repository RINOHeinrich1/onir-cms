"use client";

import { useRouter } from "next/navigation";

export function DeleteBusinessViewButton({ viewId, title }: { viewId: string; title: string }) {
  const router = useRouter();
  async function remove(): Promise<void> {
    if (!window.confirm(`Supprimer la vue métier « ${title} » ?`)) return;
    const response = await fetch(`/api/business-views/${viewId}`, { method: "DELETE" });
    if (response.ok) router.refresh();
    else window.alert("Suppression impossible");
  }
  return (
    <button type="button" className="danger" onClick={() => void remove()}>
      Supprimer
    </button>
  );
}
