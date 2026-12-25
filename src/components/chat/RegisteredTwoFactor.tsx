"use client";
import { useEffect, useRef, useState } from "react";
import type { AccountTwoFactorCommand, AccountTwoFactorState } from "@/domain/account-two-factor";

type Challenge = { challengeId: string; expiresAt: string };
type Reply = { status: number; body: Record<string, unknown> };
async function call(
  endpoint: string,
  token: string,
  command?: AccountTwoFactorCommand,
): Promise<Reply> {
  const response = await fetch(
    command === undefined ? `${endpoint}?token=${encodeURIComponent(token)}` : endpoint,
    {
      method: command === undefined ? "GET" : "POST",
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
      ...(command === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, ...command }),
          }),
    },
  );
  const body: unknown = await response.json().catch(() => null);
  return {
    status: response.status,
    body:
      body && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {},
  };
}
function message(reply: Reply) {
  return typeof reply.body.error === "string"
    ? reply.body.error
    : "Demande momentanément indisponible";
}
export function RegisteredTwoFactor({
  endpoint,
  token,
  preview,
  disabled,
  onBusy,
  reauthenticate,
}: {
  endpoint: string;
  token: string;
  preview: boolean;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  reauthenticate: () => Promise<void>;
}) {
  const [state, setState] = useState<AccountTwoFactorState | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!preview);
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    if (preview) return;
    let active = true;
    void call(endpoint, token)
      .then((reply) => {
        if (!active) return;
        const { personal, mandatory, effective, smtpConfigured } = reply.body;
        if (
          reply.status === 200 &&
          typeof personal === "boolean" &&
          typeof mandatory === "boolean" &&
          typeof effective === "boolean" &&
          typeof smtpConfigured === "boolean"
        )
          setState({ personal, mandatory, effective, smtpConfigured });
        else setError(message(reply));
      })
      .catch(() => {
        if (active) setError("État de la sécurité indisponible.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [endpoint, token, preview]);
  async function submit(command: AccountTwoFactorCommand) {
    if (busy.current || disabled) return;
    busy.current = true;
    setPending(true);
    onBusy(true);
    setError("");
    setPassword("");
    setCode("");
    try {
      const reply = await call(endpoint, token, command);
      if (
        command.action === "confirm" &&
        ((reply.status === 200 && reply.body.ok === true) ||
          reply.status === 401 ||
          reply.status >= 500 ||
          (reply.status >= 200 && reply.status < 300))
      ) {
        // On uncertain commit the M01 boundary masks private content and reloads.
        await reauthenticate();
        return;
      }
      if (reply.status === 401) {
        await reauthenticate();
        return;
      }
      if (
        reply.status === 200 &&
        typeof reply.body.challengeId === "string" &&
        typeof reply.body.expiresAt === "string"
      ) {
        setChallenge({ challengeId: reply.body.challengeId, expiresAt: reply.body.expiresAt });
      } else setError(message(reply));
    } catch {
      if (command.action === "confirm") {
        await reauthenticate().catch(() => undefined);
        return;
      }
      setError("Envoi non confirmé. Réessayez plus tard.");
    } finally {
      busy.current = false;
      setPending(false);
      onBusy(false);
    }
  }
  if (preview)
    return (
      <section>
        <h3>Double authentification email</h3>
        <p>Aperçu simulé uniquement. Aucun envoi de code ni modification de préférence.</p>
        <button type="button" className="btn ghost" onClick={() => void reauthenticate()}>
          Simuler la reconnexion
        </button>
      </section>
    );
  return (
    <section aria-label="Double authentification email">
      <h3>Double authentification email</h3>
      {loading ? <p role="status">Chargement…</p> : null}
      {error ? (
        <p role="alert" className="alert error">
          {error}
        </p>
      ) : null}
      {state ? (
        <>
          <p>Protection : {state.effective ? "activée" : "désactivée"}.</p>
          {state.mandatory ? (
            <p>Obligatoire pour cette application. Votre préférence personnelle est conservée.</p>
          ) : null}
          {!state.smtpConfigured ? (
            <p role="status">Service email indisponible. Contactez l’administrateur.</p>
          ) : null}
          {!state.mandatory && !editing ? (
            <button
              type="button"
              className="btn ghost"
              disabled={disabled || pending || !state.smtpConfigured}
              onClick={() => {
                setEditing(true);
                setError("");
              }}
            >
              {state.personal ? "Désactiver la 2FA" : "Activer la 2FA"}
            </button>
          ) : null}
          {!state.mandatory && editing ? (
            <>
              <p>
                La confirmation déconnectera toutes les sessions de ce compte dans cette
                application.
              </p>
              {challenge === null ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submit({
                      action: "start",
                      enable: !state.personal,
                      currentPassword: password,
                    });
                  }}
                >
                  <fieldset disabled={disabled || pending}>
                    <label className="field">
                      Mot de passe pour la 2FA
                      <input
                        type="password"
                        autoComplete="current-password"
                        required
                        maxLength={200}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                      />
                    </label>
                    <button type="submit" className="btn">
                      Envoyer le code de confirmation
                    </button>
                  </fieldset>
                </form>
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submit({ action: "confirm", challengeId: challenge.challengeId, code });
                  }}
                >
                  <fieldset disabled={disabled || pending}>
                    <p>Un code a été envoyé à votre email vérifié. Il expire dans 10 minutes.</p>
                    <label className="field">
                      Code de confirmation 2FA
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="[0-9]{6}"
                        required
                        maxLength={6}
                        value={code}
                        onChange={(event) => setCode(event.target.value)}
                      />
                    </label>
                    <button type="submit" className="btn">
                      Confirmer le changement de 2FA
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() =>
                        void submit({ action: "resend", challengeId: challenge.challengeId })
                      }
                    >
                      Renvoyer le code de confirmation
                    </button>
                  </fieldset>
                </form>
              )}
              <button
                type="button"
                className="btn ghost"
                disabled={pending || disabled}
                onClick={() => {
                  setEditing(false);
                  setChallenge(null);
                  setPassword("");
                  setCode("");
                  setError("");
                }}
              >
                Annuler la modification 2FA
              </button>
            </>
          ) : null}
          {pending ? <p role="status">Vérification en cours…</p> : null}
        </>
      ) : null}
    </section>
  );
}
