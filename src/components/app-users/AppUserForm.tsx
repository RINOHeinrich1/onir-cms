"use client";

import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import { NATURES_APP_USER } from "@/domain/entities/app-user";
import type { AppUserDto } from "./types";

type AppUserFormProps = {
  linkId?: string;
  editing: AppUserDto | null;
  onSaved: () => void;
  onCancel: () => void;
};

/** Formulaire de création / modification d'un utilisateur. */
export function AppUserForm({ linkId = "", editing, onSaved, onCancel }: AppUserFormProps) {
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useToastOnMessage(error);
  const [pending, setPending] = useState(false);
  const [nature, setNature] = useState<string>("physique");

  useEffect(() => {
    setNature(editing?.nature ?? "physique");
    setError(null);
  }, [editing]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      linkId,
      nom: String(data.get("nom") ?? ""),
      prenom: String(data.get("prenom") ?? ""),
      nature,
      email: String(data.get("email") ?? ""),
      activite: String(data.get("activite") ?? ""),
      fonction: String(data.get("fonction") ?? ""),
      detail: String(data.get("detail") ?? ""),
    };

    setPending(true);
    setError(null);
    try {
      const response =
        editing === null
          ? await fetch("/api/app-users", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            })
          : await fetch(`/api/app-users/${editing.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });

      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Échec de l'enregistrement");
        return;
      }
      toast.success("Utilisateur enregistré.");
      onSaved();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      {error !== null ? <p className="alert error">{error}</p> : null}

      <div className="grid-2">
        <label className="field">
          Nom *
          <input type="text" name="nom" defaultValue={editing?.nom ?? ""} required />
        </label>
        <label className="field">
          Prénom
          <input type="text" name="prenom" defaultValue={editing?.prenom ?? ""} />
        </label>
      </div>

      <div className="grid-2">
        <label className="field">
          Nature *
          <UiSelect value={nature} onChange={(event) => setNature(event.target.value)}>
            {NATURES_APP_USER.map((value) => (
              <option key={value} value={value}>
                {value === "physique" ? "Personne physique" : "Personne morale"}
              </option>
            ))}
          </UiSelect>
        </label>
        <label className="field">
          Email *
          <input type="email" name="email" defaultValue={editing?.email ?? ""} required />
        </label>
      </div>

      <div className="grid-2">
        <label className="field">
          Activité
          <input type="text" name="activite" defaultValue={editing?.activite ?? ""} />
        </label>
        <label className="field">
          Fonction
          <input type="text" name="fonction" defaultValue={editing?.fonction ?? ""} />
        </label>
      </div>

      <label className="field">
        Autre détail
        <textarea name="detail" rows={3} defaultValue={editing?.detail ?? ""} />
      </label>

      <div className="tools">
        <button type="submit" className="btn small" disabled={pending}>
          {pending ? "Enregistrement…" : "Enregistrer"}
        </button>
        <button type="button" className="btn ghost small" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}
