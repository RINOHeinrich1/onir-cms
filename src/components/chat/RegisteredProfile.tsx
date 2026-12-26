"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  AccountProfile,
  AccountProfileField,
  AccountProfilePatch,
  AccountProfileResult,
  AccountProfileValue,
} from "@/domain/account-profile";
import { requestAccountProfile } from "@/lib/account-profile-client";

type ProfileRequest = (
  patch?: AccountProfilePatch,
  signal?: AbortSignal,
) => Promise<AccountProfileResult>;

export function RegisteredProfileButton({ open }: { open: () => void }) {
  return (
    <div className="registered-account-controls">
      <button type="button" className="btn ghost small" onClick={open}>
        Mon profil
      </button>
    </div>
  );
}

export function RegisteredProfileControl({ token }: { token: string }) {
  const [open, setOpen] = useState(false);
  const request = useCallback<ProfileRequest>(
    (patch, signal) => requestAccountProfile("/api/app-auth/profile", token, patch, signal),
    [token],
  );
  return (
    <>
      <RegisteredProfileButton open={() => setOpen(true)} />
      {open ? <RegisteredProfileDialog request={request} close={() => setOpen(false)} /> : null}
    </>
  );
}

function FieldEditor({
  field,
  value,
  set,
}: {
  field: AccountProfileField;
  value: AccountProfileValue | undefined;
  set: (value: AccountProfileValue) => void;
}) {
  const title = field.label + (field.required ? " *" : "");
  if (!field.editable)
    return (
      <div className="field">
        <span>{title}</span>
        <span className="hint">
          {value !== undefined && value !== null
            ? String(value) + " — non modifiable"
            : field.present
              ? "Renseigné — non modifiable"
              : "Non renseigné — non modifiable"}
        </span>
      </div>
    );
  if (field.type === "multi") {
    const selected = Array.isArray(value)
      ? value
      : typeof value === "string"
        ? value.split(",").map((s) => s.trim())
        : [];
    return (
      <fieldset className="field">
        <legend>{title}</legend>
        {(field.options ?? []).map((option) => (
          <label className="check" key={option}>
            <input
              type="checkbox"
              checked={selected.includes(option)}
              onChange={(event) =>
                set(
                  event.target.checked
                    ? [...selected, option]
                    : selected.filter((entry) => entry !== option),
                )
              }
            />
            <span>{option}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  const raw = value === null || value === undefined ? "" : String(value);
  if (field.type === "select")
    return (
      <label className="field">
        {title}
        <select value={raw} onChange={(event) => set(event.target.value)} required={field.required}>
          <option value="">— Choisir —</option>
          {raw !== "" && !field.options?.includes(raw) ? (
            <option value={raw} disabled>
              {raw} (ancien)
            </option>
          ) : null}
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    );
  if (field.type === "textarea")
    return (
      <label className="field">
        {title}
        <textarea
          value={raw}
          required={field.required}
          onChange={(event) => set(event.target.value)}
        />
      </label>
    );
  const numeric = field.type === "number" || field.type === "integer";
  const type = numeric
    ? "number"
    : ["email", "date", "url"].includes(field.type)
      ? field.type
      : "text";
  return (
    <label className="field">
      {title}
      <input
        type={type}
        value={raw}
        required={field.required}
        {...(numeric ? { step: field.type === "integer" ? "1" : "any" } : {})}
        {...(field.type === "datetime" ? { placeholder: "2026-12-25T10:00:00Z" } : {})}
        onChange={(event) => {
          const input = event.target.value;
          set(numeric ? (input === "" ? null : Number(input)) : input);
        }}
      />
    </label>
  );
}

/** Rendu hôte, y compris pour un template tiers qui demande l'ouverture.
 * Toujours monté à la demande, démonté avec la session M01. */
export function RegisteredProfileDialog({
  request,
  close,
}: {
  request: ProfileRequest;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const titleId = useId();
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [nom, setNom] = useState("");
  const [prenom, setPrenom] = useState("");
  const [changes, setChanges] = useState<Record<string, AccountProfileValue>>({});
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const receive = useCallback((value: AccountProfile) => {
    setProfile(value);
    setNom(value.nom);
    setPrenom(value.prenom);
    setChanges({});
  }, []);
  const load = useCallback(async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPending(true);
    setError("");
    setNotice("");
    setProfile(null);
    setChanges({});
    const result = await request(undefined, controller.signal);
    if (controller.signal.aborted) return;
    if (result.status === "ok") receive(result.profile);
    else setError(result.message);
    setPending(false);
  }, [request, receive]);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    return () => abort.current?.abort();
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (profile === null || pending) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPending(true);
    setError("");
    setNotice("");
    const result = await request(
      {
        revision: profile.revision,
        ...(nom === profile.nom ? {} : { nom }),
        ...(prenom === profile.prenom ? {} : { prenom }),
        profileData: changes,
      },
      controller.signal,
    );
    if (controller.signal.aborted) return;
    if (result.status === "ok") {
      receive(result.profile);
      setNotice("Votre profil a été enregistré.");
    } else {
      setError(result.message);
      // A revoked session must not leave its private form visible.
      if (result.code === "SESSION_REQUIRED") {
        setProfile(null);
        setNom("");
        setPrenom("");
        setChanges({});
      }
    }
    setPending(false);
  }
  return (
    <dialog
      className="registered-profile-dialog"
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="registered-profile-heading">
        <h2 id={titleId}>Mon profil</h2>
        <button type="button" className="btn ghost small" onClick={close}>
          Fermer
        </button>
      </div>
      {pending ? <p role="status">Chargement…</p> : null}
      {error !== "" ? (
        <div role="alert" className="alert error">
          {error}
          <button
            type="button"
            className="btn ghost small"
            disabled={pending}
            onClick={() => void load()}
          >
            Recharger le profil
          </button>
        </div>
      ) : null}
      {notice !== "" ? <p role="status">{notice}</p> : null}
      {profile !== null ? (
        <form onSubmit={(event) => void save(event)}>
          <fieldset disabled={pending}>
            <label className="field">
              Nom *
              <input
                value={nom}
                maxLength={200}
                required
                onChange={(event) => setNom(event.target.value)}
              />
            </label>
            <label className="field">
              Prénom
              <input
                value={prenom}
                maxLength={200}
                onChange={(event) => setPrenom(event.target.value)}
              />
            </label>
            <label className="field">
              Email de connexion
              <input type="email" readOnly value={profile.email} />
            </label>
            {profile.fields.map((field) => (
              <FieldEditor
                key={field.name}
                field={field}
                value={Object.hasOwn(changes, field.name) ? changes[field.name] : field.value}
                set={(value) => setChanges((previous) => ({ ...previous, [field.name]: value }))}
              />
            ))}
            <button className="btn" type="submit">
              Enregistrer mon profil
            </button>
          </fieldset>
        </form>
      ) : null}
    </dialog>
  );
}
