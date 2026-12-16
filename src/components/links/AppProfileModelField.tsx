"use client";

import { useEffect, useState } from "react";
import { UiSelect } from "@/components/ui/UiSelect";

type FicheModelOption = { id: string; label: string; version: number };

export function AppProfileModelField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [models, setModels] = useState<FicheModelOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const response = await fetch("/api/fiches-collecte", { cache: "no-store" });
        const json = (await response.json()) as { fiches?: FicheModelOption[]; error?: string };
        if (!response.ok) throw new Error(json.error ?? "Chargement impossible");
        if (!cancelled) setModels(json.fiches ?? []);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Chargement impossible");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="field">
      <span>Modèle de fiches de profil</span>
      <UiSelect
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={loading}
        aria-label="Modèle de fiches de profil"
      >
        <option value="">— Choisir un modèle de profil —</option>
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.label} (v{model.version})
          </option>
        ))}
      </UiSelect>
      <p className="hint" style={{ marginTop: 6 }}>
        {error ??
          "Un modèle de fiches ne peut être utilisé comme profil que par une seule application. L’email de connexion reste un champ système."}
      </p>
    </div>
  );
}
