"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { channelApiPayload } from "@/components/links/LinkChannelsFields";
import { channelDraftsFromLink } from "@/components/links/link-channel-drafts";
import type { ChatLinkRow } from "@/components/links/types";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";

type Policy = { id: string; titre: string; texte: string; lien: string; actif: boolean };

export function LinkConfidentialitySettings({
  link,
  policies,
  canWrite,
}: {
  link: ChatLinkRow;
  policies: readonly Policy[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const initialDrafts = useMemo(() => channelDraftsFromLink(link), [link]);
  const [selected, setSelected] = useState(initialDrafts.page.confidentialiteId);
  const [items, setItems] = useState<Policy[]>([...policies]);
  const [importOpen, setImportOpen] = useState(false);
  const [importTitle, setImportTitle] = useState("");
  const [importText, setImportText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const current = items.find((entry) => entry.id === selected) ?? null;
  const pageEnabled = initialDrafts.page.enabled;

  async function save(selectedId = selected): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const page = { ...initialDrafts.page, confidentialiteId: selectedId };
      const response = await fetch(`/api/links/${link.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channels: {
            page: channelApiPayload(page),
            widget: channelApiPayload(initialDrafts.widget),
          },
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Enregistrement impossible");
      toast.success("Politique de confidentialité enregistrée.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  async function importPolicy(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/confidentialites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titre: importTitle.trim(),
          texte: importText.trim(),
          lien: "",
          actif: true,
        }),
      });
      const json = (await response.json()) as { confidentialite?: Policy; error?: string };
      if (!response.ok || json.confidentialite === undefined) {
        throw new Error(json.error ?? "Import impossible");
      }
      const created = json.confidentialite;
      setItems((currentItems) => [...currentItems, created]);
      setSelected(created.id);
      setImportOpen(false);
      setImportTitle("");
      setImportText("");
      await save(created.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Import impossible");
    } finally {
      setPending(false);
    }
  }

  async function onFile(file: File | undefined): Promise<void> {
    if (file === undefined) return;
    setImportText(await file.text());
    if (importTitle.trim() === "") setImportTitle(file.name.replace(/\.[^.]+$/, ""));
  }

  return (
    <section className="card" style={{ display: "grid", gap: "1rem" }}>
      <div>
        <h1 className="text-title">Confidentialité</h1>
        <p className="hint">
          Politique affichée sur la page publique du lien. Le widget n’affiche pas de politique.
        </p>
      </div>
      {error !== null ? <p className="alert error">{error}</p> : null}

      {!pageEnabled ? (
        <p className="hint">
          La page publique est désactivée pour ce lien : aucune politique n’est affichée.
        </p>
      ) : (
        <>
          <div style={{ display: "grid", gap: "0.5rem" }}>
            <label className="field">
              Politique de confidentialité
              <UiSelect
                value={selected}
                disabled={!canWrite || pending}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">— Aucune politique —</option>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.titre}
                    {item.actif ? "" : " (inactive)"}
                  </option>
                ))}
              </UiSelect>
            </label>
            <div className="tools" style={{ flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn"
                disabled={!canWrite || pending}
                onClick={() => void save()}
              >
                {pending ? "Enregistrement…" : "Utiliser cette politique"}
              </button>
              {current !== null ? (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() =>
                    router.push(`/confidentialites?politique=${encodeURIComponent(current.id)}`)
                  }
                >
                  Ouvrir la politique
                </button>
              ) : null}
              {canWrite ? (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={pending}
                  onClick={() => setImportOpen((open) => !open)}
                >
                  Importer une politique
                </button>
              ) : null}
            </div>
          </div>

          <div className="card" style={{ background: "var(--surface-2, #f7f9fc)" }}>
            {current === null ? (
              <p className="hint">Sélectionnez une politique pour afficher son aperçu.</p>
            ) : (
              <>
                <h2 style={{ marginTop: 0 }}>{current.titre}</h2>
                <p style={{ whiteSpace: "pre-wrap" }}>{current.texte}</p>
                {current.lien !== "" ? (
                  <a href={current.lien} target="_blank" rel="noopener noreferrer">
                    {current.lien}
                  </a>
                ) : null}
              </>
            )}
          </div>

          {importOpen ? (
            <div className="card" style={{ display: "grid", gap: "0.75rem" }}>
              <h3 style={{ margin: 0 }}>Importer une politique</h3>
              <label className="field">
                Fichier texte / Markdown / HTML
                <input
                  type="file"
                  accept=".txt,.md,.markdown,.html,.htm,text/plain,text/markdown,text/html"
                  onChange={(event) => void onFile(event.target.files?.[0])}
                />
              </label>
              <label className="field">
                Titre
                <input
                  type="text"
                  maxLength={120}
                  value={importTitle}
                  onChange={(event) => setImportTitle(event.target.value)}
                />
              </label>
              <label className="field">
                Contenu
                <textarea
                  rows={6}
                  value={importText}
                  onChange={(event) => setImportText(event.target.value)}
                />
              </label>
              <div className="tools">
                <button
                  type="button"
                  className="btn"
                  disabled={pending || importTitle.trim() === "" || importText.trim() === ""}
                  onClick={() => void importPolicy()}
                >
                  {pending ? "Import…" : "Importer et utiliser"}
                </button>
                <button type="button" className="btn ghost" onClick={() => setImportOpen(false)}>
                  Annuler
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
