"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { channelApiPayload } from "@/components/links/LinkChannelsFields";
import { channelDraftsFromLink } from "@/components/links/link-channel-drafts";
import type { ChatLinkRow } from "@/components/links/types";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";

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
  const initialSelected = initialDrafts.page.confidentialiteId;
  const [savedId, setSavedId] = useState(initialSelected);
  const [selected, setSelected] = useState(initialSelected);
  const [items, setItems] = useState<Policy[]>([...policies]);
  const [importOpen, setImportOpen] = useState(false);
  const [replaceTarget, setReplaceTarget] = useState<Policy | null>(null);
  const [importTitle, setImportTitle] = useState("");
  const [importText, setImportText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const current = items.find((entry) => entry.id === selected) ?? null;
  const pageEnabled = initialDrafts.page.enabled;

  async function save(selectedId: string): Promise<void> {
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
      setSavedId(selectedId);
      setSelected(selectedId);
      toast.success("Politique de confidentialité enregistrée.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  function openImport(target: Policy | null): void {
    setReplaceTarget(target);
    setImportTitle(target === null ? "" : `${target.titre} — nouvelle version`);
    setImportText(target?.texte ?? "");
    setImportOpen(true);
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
      setReplaceTarget(null);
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
          Choisissez la politique affichée sur la page publique du lien. Le widget n’affiche pas de
          politique de confidentialité.
        </p>
      </div>
      {error !== null ? <p className="alert error">{error}</p> : null}

      {!pageEnabled ? (
        <p className="hint">
          La page publique est désactivée pour ce lien : aucune politique n’est affichée.
        </p>
      ) : (
        <>
          {items.length === 0 ? (
            <div className="card" style={{ display: "grid", gap: "0.75rem" }}>
              <p className="hint">Aucune politique de confidentialité n’existe encore.</p>
              {canWrite ? (
                <div>
                  <button type="button" className="btn" onClick={() => openImport(null)}>
                    Importer une politique
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <ul className="confidentialites-list">
              {items.map((policy) => (
                <li
                  key={policy.id}
                  className={`confidentialite-card confidentiality-choice${selected === policy.id ? " is-selected" : ""}`}
                >
                  <div className="confidentialite-card-body">
                    <label className="confidentiality-choice-head">
                      <input
                        type="radio"
                        name="confidentialite"
                        checked={selected === policy.id}
                        disabled={!canWrite || pending}
                        onChange={() => setSelected(policy.id)}
                      />
                      <span>
                        <strong>{policy.titre}</strong>
                        <span className={`badge ${policy.actif ? "" : "muted"}`}>
                          {policy.actif ? "Active" : "Inactive"}
                        </span>
                        {savedId === policy.id ? <span className="badge">Sélectionnée</span> : null}
                      </span>
                    </label>
                    <p className="confidentialite-card-excerpt">{policy.texte}</p>
                  </div>
                  <div className="confidentialite-card-actions">
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={() =>
                        router.push(`/confidentialites?politique=${encodeURIComponent(policy.id)}`)
                      }
                    >
                      Ouvrir
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      disabled={!canWrite || pending || savedId === policy.id}
                      onClick={() => void save(policy.id)}
                    >
                      {savedId === policy.id ? "Sélectionnée" : "Sélectionner"}
                    </button>
                    <button
                      type="button"
                      className="btn ghost small"
                      disabled={!canWrite || pending}
                      onClick={() => openImport(policy)}
                    >
                      Remplacer
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {current !== null ? (
            <div className="card confidentiality-preview">
              <h2 style={{ marginTop: 0 }}>{current.titre}</h2>
              <p style={{ whiteSpace: "pre-wrap" }}>{current.texte}</p>
              {current.lien !== "" ? (
                <a href={current.lien} target="_blank" rel="noopener noreferrer">
                  {current.lien}
                </a>
              ) : null}
            </div>
          ) : null}

          {importOpen ? (
            <div className="card" style={{ display: "grid", gap: "0.75rem" }}>
              <h3 style={{ margin: 0 }}>
                {replaceTarget === null
                  ? "Importer une politique"
                  : `Remplacer « ${replaceTarget.titre} » par une nouvelle politique`}
              </h3>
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
                  {pending
                    ? "Import…"
                    : replaceTarget === null
                      ? "Importer et sélectionner"
                      : "Importer et remplacer"}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    setImportOpen(false);
                    setReplaceTarget(null);
                  }}
                >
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
