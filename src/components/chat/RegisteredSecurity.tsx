"use client";
import { useEffect, useId, useRef, useState } from "react";
import {
  type AccountPasswordChange,
  type AccountPasswordResult,
  parseAccountPasswordChange,
} from "@/domain/account-password";
import { requestAccountPassword } from "@/lib/account-password-client";
import { RegisteredTwoFactor } from "./RegisteredTwoFactor";

type PasswordRequest = (change: AccountPasswordChange) => Promise<AccountPasswordResult>;
export function RegisteredSecurityButton({ open }: { open: () => void }) {
  return (
    <div className="registered-account-controls">
      <button type="button" className="btn ghost small" onClick={open}>
        Sécurité du compte
      </button>
    </div>
  );
}
export function RegisteredSecurityControl({
  token,
  reauthenticate,
}: {
  token: string;
  reauthenticate: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <RegisteredSecurityButton open={() => setOpen(true)} />
      {open ? (
        <RegisteredSecurityDialog
          request={(change) => requestAccountPassword("/api/app-auth/password", token, change)}
          close={() => setOpen(false)}
          reauthenticate={reauthenticate}
          twoFactorEndpoint="/api/app-auth/two-factor/preference"
          token={token}
        />
      ) : null}
    </>
  );
}
/** Les valeurs restent dans le formulaire hôte ; même un iframe déclaré
 * accountSecurity ne reçoit qu'une action d'ouverture sans paramètres. */
export function RegisteredSecurityDialog({
  request,
  close,
  reauthenticate,
  twoFactorEndpoint,
  token,
  preview = false,
}: {
  request: PasswordRequest;
  close: () => void;
  reauthenticate: () => Promise<void>;
  twoFactorEndpoint: string;
  token: string;
  preview?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [twoFactorPending, setTwoFactorPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  const clear = () => {
    setCurrent("");
    setNext("");
    setConfirmation("");
  };
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || twoFactorPending) return;
    const change = parseAccountPasswordChange({ currentPassword: current, newPassword: next });
    if (!change) {
      setError("Choisissez un nouveau mot de passe différent de 8 à 200 caractères.");
      return;
    }
    if (next !== confirmation) {
      setError("Les nouveaux mots de passe ne correspondent pas.");
      return;
    }
    busy.current = true;
    setPending(true);
    setError("");
    clear();
    let result: AccountPasswordResult;
    try {
      result = await request(change);
    } catch {
      result = { status: "uncertain", message: "Le changement n’a pas pu être confirmé." };
    }
    if (
      result.status === "ok" ||
      result.status === "unauthorized" ||
      result.status === "uncertain"
    ) {
      // Confirmed or uncertain mutation: never remount private chat. The M01
      // boundary revokes any remaining session and reloads, or masks on failure.
      try {
        await reauthenticate();
      } catch {
        setError("Reconnectez-vous pour continuer.");
      }
      return;
    }
    busy.current = false;
    setPending(false);
    setError(result.message);
  }
  return (
    <dialog
      className="registered-profile-dialog"
      ref={dialog}
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy.current && !twoFactorPending) close();
      }}
    >
      <div className="registered-profile-heading">
        <h2 id={title}>Sécurité du compte</h2>
        <button
          type="button"
          className="btn ghost small"
          disabled={pending || twoFactorPending}
          onClick={close}
        >
          Fermer
        </button>
      </div>
      {preview ? (
        <>
          <p>Simulation uniquement. Ne saisissez aucun mot de passe réel.</p>
          <button
            className="btn"
            type="button"
            onClick={() => void reauthenticate().catch(() => undefined)}
          >
            Simuler un changement de mot de passe
          </button>
        </>
      ) : (
        <>
          <p>
            Après le changement, toutes les sessions de ce compte dans cette application seront
            déconnectées.
          </p>
          {error ? (
            <p role="alert" className="alert error">
              {error}
            </p>
          ) : null}
          {pending ? <p role="status">Changement en cours…</p> : null}
          <form onSubmit={(event) => void submit(event)}>
            <fieldset disabled={pending || twoFactorPending}>
              <label className="field">
                Mot de passe actuel
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  maxLength={200}
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                />
              </label>
              <label className="field">
                Nouveau mot de passe
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={200}
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                />
              </label>
              <label className="field">
                Confirmer le nouveau mot de passe
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={200}
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                />
              </label>
              <button className="btn" type="submit">
                Changer mon mot de passe
              </button>
            </fieldset>
          </form>
        </>
      )}
      <RegisteredTwoFactor
        endpoint={twoFactorEndpoint}
        token={token}
        preview={preview}
        disabled={pending}
        onBusy={setTwoFactorPending}
        reauthenticate={reauthenticate}
      />
    </dialog>
  );
}
