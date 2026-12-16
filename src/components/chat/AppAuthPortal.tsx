"use client";

import { useState } from "react";
import { UiSelect } from "@/components/ui/UiSelect";
import type { TemplateProfileField } from "@/domain/template-contract";

type Props = {
  token: string;
  title: string;
  consent: { texte: string; lien: string } | null;
  profileFields?: TemplateProfileField[];
};

type Step =
  | { kind: "login" }
  | { kind: "register" }
  | { kind: "verify_email"; challengeId: string; email: string }
  | { kind: "two_factor"; challengeId: string; email: string }
  | { kind: "pending"; message: string };

async function postJson(
  url: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof json.error === "string" ? json.error : "Une erreur est survenue");
  }
  return json;
}

/** Écran hôte de secours pour le mode `registered` (ADR-0177). */
export function AppAuthPortal({ token, title, consent, profileFields = [] }: Props) {
  const [step, setStep] = useState<Step>({ kind: "login" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [consentement, setConsentement] = useState(false);
  const [profileData, setProfileData] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const refresh = (): void => {
    window.location.reload();
  };

  const handleLogin = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      const result = await postJson("/api/app-auth/login", { token, email, password });
      if (result.step === "pending_approval") {
        setStep({
          kind: "pending",
          message:
            typeof result.message === "string"
              ? result.message
              : "Votre inscription est en attente de validation administrateur.",
        });
      } else if (result.step === "verify_email" && typeof result.challengeId === "string") {
        setStep({ kind: "verify_email", challengeId: result.challengeId, email });
        setCode("");
        setNotice("Un code de vérification a été envoyé à votre adresse email.");
        setNotice("Votre compte doit être activé : un nouveau code de vérification a été envoyé.");
      } else if (result.step === "two_factor" && typeof result.challengeId === "string") {
        setStep({ kind: "two_factor", challengeId: result.challengeId, email });
        setCode("");
      } else if (result.step === "authenticated") {
        refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Connexion impossible");
    } finally {
      setPending(false);
    }
  };

  const handleRegister = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      const payloadProfile: Record<string, unknown> = {};
      for (const field of profileFields) {
        const raw = profileData[field.name]?.trim() ?? "";
        if (raw === "") continue;
        payloadProfile[field.name] = field.type === "number" ? Number(raw) : raw;
      }
      const result = await postJson("/api/app-auth/register", {
        token,
        email,
        password,
        consentement,
        ...(Object.keys(payloadProfile).length === 0 ? {} : { profileData: payloadProfile }),
      });
      if (result.step === "verify_email" && typeof result.challengeId === "string") {
        setStep({ kind: "verify_email", challengeId: result.challengeId, email });
        setCode("");
        setNotice("Un code de vérification a été envoyé à votre adresse email.");
      } else if (result.step === "login") {
        setStep({ kind: "login" });
        setNotice(
          typeof result.message === "string"
            ? result.message
            : "Votre compte existe déjà. Connectez-vous.",
        );
      } else if (result.step === "pending_approval") {
        setStep({
          kind: "pending",
          message:
            typeof result.message === "string"
              ? result.message
              : "Votre inscription est en attente de validation.",
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Inscription impossible");
    } finally {
      setPending(false);
    }
  };

  const handleCode = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (step.kind !== "verify_email" && step.kind !== "two_factor") return;
    setError(null);
    setPending(true);
    try {
      if (step.kind === "verify_email") {
        const result = await postJson("/api/app-auth/verify-email", {
          token,
          challengeId: step.challengeId,
          code,
        });
        if (result.status === "pending_approval") {
          setStep({
            kind: "pending",
            message:
              "Votre email est vérifié. Votre inscription doit maintenant être validée par un administrateur.",
          });
        } else {
          setStep({ kind: "login" });
          setNotice("Votre inscription est active. Vous pouvez vous connecter.");
        }
      } else {
        await postJson("/api/app-auth/two-factor/verify", {
          token,
          challengeId: step.challengeId,
          code,
        });
        refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Code invalide");
    } finally {
      setPending(false);
    }
  };

  const handleResend = async (): Promise<void> => {
    if (step.kind !== "verify_email" && step.kind !== "two_factor") return;
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      const result = await postJson("/api/app-auth/auth-otp/resend", {
        token,
        challengeId: step.challengeId,
      });
      if (
        (result.step === "verify_email" || result.step === "two_factor") &&
        typeof result.challengeId === "string"
      ) {
        setStep({
          kind: result.step === "two_factor" ? "two_factor" : "verify_email",
          challengeId: result.challengeId,
          email: step.email,
        });
        setCode("");
        setNotice(
          result.step === "two_factor"
            ? "Un nouveau code de connexion a été envoyé."
            : "Un nouveau code de vérification a été envoyé.",
        );
      } else if (result.step === "pending_approval") {
        setStep({
          kind: "pending",
          message:
            typeof result.message === "string"
              ? result.message
              : "Votre inscription est en attente de validation.",
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de renvoyer le code");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="chat-gate">
      <section className="card">
        <span className="eyebrow">{title}</span>
        <h2>
          {step.kind === "login"
            ? "Connexion"
            : step.kind === "register"
              ? "Créer un compte"
              : step.kind === "verify_email"
                ? "Vérifier votre email"
                : step.kind === "two_factor"
                  ? "Vérification en deux étapes"
                  : "Inscription en attente"}
        </h2>
        {notice === null ? null : <p className="alert success">{notice}</p>}
        {step.kind === "pending" ? (
          <>
            <p className="hint">{step.message}</p>
            <button type="button" className="btn" onClick={() => setStep({ kind: "login" })}>
              Retour à la connexion
            </button>
          </>
        ) : step.kind === "verify_email" || step.kind === "two_factor" ? (
          <form className="form" onSubmit={(event) => void handleCode(event)}>
            <p className="hint">
              Un code à 6 chiffres a été envoyé à <strong>{step.email}</strong>.
            </p>
            <label className="field">
              Code de vérification
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
              />
            </label>
            {error === null ? null : <p className="alert error">{error}</p>}
            <button type="submit" className="btn" disabled={pending}>
              {pending ? "Vérification…" : "Valider le code"}
            </button>
            <button
              type="button"
              className="btn ghost small"
              disabled={pending}
              onClick={() => void handleResend()}
            >
              Renvoyer le code
            </button>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                setError(null);
                setNotice(null);
                setStep({ kind: "login" });
              }}
            >
              Retour
            </button>
          </form>
        ) : (
          <form
            className="form"
            onSubmit={(event) =>
              void (step.kind === "login" ? handleLogin(event) : handleRegister(event))
            }
          >
            <label className="field">
              Email
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>
            <label className="field">
              Mot de passe
              <input
                type="password"
                autoComplete={step.kind === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={step.kind === "register" ? 8 : undefined}
                required
              />
            </label>
            {step.kind === "register"
              ? profileFields.map((field) => {
                  const value = profileData[field.name] ?? "";
                  const setValue = (next: string): void =>
                    setProfileData((current) => ({ ...current, [field.name]: next }));
                  const label = `${field.label}${field.required ? " *" : ""}`;
                  if (field.type === "textarea") {
                    return (
                      <label className="field" key={field.name}>
                        {label}
                        <textarea
                          value={value}
                          onChange={(event) => setValue(event.target.value)}
                          required={field.required}
                          rows={3}
                        />
                      </label>
                    );
                  }
                  if (field.type === "select" && (field.options?.length ?? 0) > 0) {
                    return (
                      <label className="field" key={field.name}>
                        {label}
                        <UiSelect value={value} onChange={(event) => setValue(event.target.value)}>
                          <option value="">— Choisir —</option>
                          {(field.options ?? []).map((option) => (
                            <option key={option} value={option}>
                              {option}
                            </option>
                          ))}
                        </UiSelect>
                      </label>
                    );
                  }
                  const inputType =
                    field.type === "email"
                      ? "email"
                      : field.type === "url"
                        ? "url"
                        : field.type === "number"
                          ? "number"
                          : "text";
                  return (
                    <label className="field" key={field.name}>
                      {label}
                      <input
                        type={inputType}
                        value={value}
                        placeholder={field.example ?? ""}
                        onChange={(event) => setValue(event.target.value)}
                        required={field.required}
                      />
                    </label>
                  );
                })
              : null}
            {step.kind === "register" && consent !== null ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={consentement}
                  onChange={(event) => setConsentement(event.target.checked)}
                />
                <span>
                  J’accepte la politique de confidentialité.{" "}
                  <a href={consent.lien} target="_blank" rel="noreferrer">
                    Lire
                  </a>
                </span>
              </label>
            ) : null}
            {error === null ? null : <p className="alert error">{error}</p>}
            <button type="submit" className="btn" disabled={pending}>
              {pending ? "En cours…" : step.kind === "login" ? "Se connecter" : "Créer mon compte"}
            </button>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                setError(null);
                setNotice(null);
                setStep({ kind: step.kind === "login" ? "register" : "login" });
              }}
            >
              {step.kind === "login" ? "Je n’ai pas de compte" : "J’ai déjà un compte"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
