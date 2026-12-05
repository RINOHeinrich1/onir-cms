"use client";

import { useState } from "react";
import type { OrganizationWebImportSettings } from "@/application/ports/organization-web-import-settings-repository";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";

const MB = 1024 * 1024;

export function WebImportSettingsPanel({
  initial,
  canManage,
}: {
  initial: OrganizationWebImportSettings;
  canManage: boolean;
}) {
  const toast = useToast();
  const [settings, setSettings] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  function preset(kind: "standard" | "extended"): void {
    setSettings(
      kind === "standard"
        ? { maxChars: 40_000, maxPages: 5, maxDepth: 1, maxPageBytes: MB, timeoutMs: 10_000 }
        : {
            maxChars: 100_000,
            maxPages: 20,
            maxDepth: 3,
            maxPageBytes: 2 * MB,
            timeoutMs: 15_000,
          },
    );
  }

  async function save(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/organization/web-import-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const json = (await response.json()) as {
        settings?: OrganizationWebImportSettings;
        error?: string;
      };
      if (!response.ok || json.settings === undefined) {
        throw new Error(json.error ?? "Enregistrement impossible");
      }
      setSettings(json.settings);
      toast.success("Limites d’import web enregistrées.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card" style={{ marginTop: "1rem" }}>
      <div className="page-head" style={{ marginBottom: "0.75rem" }}>
        <div>
          <h2 className="text-title" style={{ fontSize: "1.15rem" }}>
            Imports web et budget de récupération
          </h2>
          <p className="hint">
            Limites du crawler utilisé par la génération de chatbot et l’import de connaissances.
          </p>
        </div>
      </div>

      <div className="data-search-form" style={{ marginBottom: "0.9rem" }}>
        <button type="button" className="btn ghost small" onClick={() => preset("standard")}>
          Standard
        </button>
        <button type="button" className="btn ghost small" onClick={() => preset("extended")}>
          Étendu
        </button>
      </div>

      <div className="field-row">
        <label className="field">
          Caractères maximum récupérés (par site)
          <input
            type="number"
            min={4_000}
            max={200_000}
            step={1_000}
            value={settings.maxChars}
            onChange={(event) => setSettings({ ...settings, maxChars: Number(event.target.value) })}
          />
        </label>
        <label className="field">
          Pages maximum
          <input
            type="number"
            min={1}
            max={20}
            value={settings.maxPages}
            onChange={(event) => setSettings({ ...settings, maxPages: Number(event.target.value) })}
          />
        </label>
        <label className="field">
          Profondeur
          <input
            type="number"
            min={0}
            max={3}
            value={settings.maxDepth}
            onChange={(event) => setSettings({ ...settings, maxDepth: Number(event.target.value) })}
          />
        </label>
        <label className="field">
          Taille maximale par page (Mo)
          <input
            type="number"
            min={1}
            max={5}
            step={1}
            value={Math.round(settings.maxPageBytes / MB)}
            onChange={(event) =>
              setSettings({ ...settings, maxPageBytes: Number(event.target.value) * MB })
            }
          />
        </label>
        <label className="field">
          Timeout (secondes)
          <input
            type="number"
            min={5}
            max={60}
            value={Math.round(settings.timeoutMs / 1000)}
            onChange={(event) =>
              setSettings({ ...settings, timeoutMs: Number(event.target.value) * 1000 })
            }
          />
        </label>
      </div>

      <p className="hint">
        Ces réglages bornent la récupération par site, pas la taille du prompt. La génération de
        chatbot analyse jusqu’à 45 000 caractères de contexte site/documents ; l’import de
        connaissances applique aussi 8 000 caractères par source. Les troncatures sont signalées.
      </p>

      <button
        type="button"
        className="btn small"
        disabled={!canManage || pending}
        onClick={() => void save()}
      >
        {pending ? "Enregistrement…" : "Enregistrer les limites"}
      </button>
    </section>
  );
}
