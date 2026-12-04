"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { type ChatLinkOption, loadChatLinkOptions } from "@/components/ui/chat-link-options";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import type { FicheCollecteDto } from "./types";

export function FicheDefaultScopeEditor({ fiche }: { fiche: FicheCollecteDto }) {
  const router = useRouter();
  const toast = useToast();
  const [scopeMode, setScopeMode] = useState<"global" | "restricted" | "none">(
    fiche.defaultScopeMode ?? "global",
  );
  const [chatLinkIds, setChatLinkIds] = useState<string[]>(fiche.defaultChatLinkIds ?? []);
  const [links, setLinks] = useState<ChatLinkOption[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  useEffect(() => {
    void loadChatLinkOptions()
      .then(setLinks)
      .catch(() => setError("Impossible de charger les chatbots."));
  }, []);

  async function save(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/fiches-collecte/${fiche.id}/default-scope`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scopeMode,
          chatLinkIds: scopeMode === "restricted" ? chatLinkIds : [],
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Enregistrement impossible");
      toast.success("Permission par défaut mise à jour.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card" style={{ marginTop: "1rem" }}>
      <h2>Nouvelles fiches</h2>
      <p className="hint">
        Permission appliquée aux fiches créées dans ce modèle. Les fiches existantes ne changent
        pas.
      </p>
      <label className="field">
        Permission par défaut
        <select
          value={scopeMode}
          disabled={pending}
          onChange={(event) => setScopeMode(event.target.value as typeof scopeMode)}
        >
          <option value="global">Partagée avec tous les chatbots</option>
          <option value="restricted">Restreinte à certains chatbots</option>
          <option value="none">Sans accès chatbot</option>
        </select>
      </label>
      {scopeMode === "restricted" ? (
        <fieldset className="field">
          <legend>Chatbots autorisés par défaut *</legend>
          {links.map((link) => (
            <label key={link.id} className="check">
              <input
                type="checkbox"
                checked={chatLinkIds.includes(link.id)}
                disabled={pending}
                onChange={() =>
                  setChatLinkIds((current) =>
                    current.includes(link.id)
                      ? current.filter((id) => id !== link.id)
                      : [...current, link.id],
                  )
                }
              />{" "}
              {link.label}
            </label>
          ))}
        </fieldset>
      ) : null}
      <button type="button" className="btn small" disabled={pending} onClick={() => void save()}>
        {pending ? "Enregistrement…" : "Enregistrer la permission"}
      </button>
    </section>
  );
}
