"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AppProfileModelField } from "@/components/links/AppProfileModelField";
import { InternalChatAccessField } from "@/components/links/InternalChatAccessField";
import { channelApiPayload } from "@/components/links/LinkChannelsFields";
import { channelDraftsFromLink } from "@/components/links/link-channel-drafts";
import type { ChatLinkRow } from "@/components/links/types";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import type { ActiveLinkIdentificationMode } from "@/domain/entities/chat";

export function LinkIdentificationSettings({
  link,
  canWrite,
  smtpStatus,
}: {
  link: ChatLinkRow;
  canWrite: boolean;
  smtpStatus: "unavailable" | "last-failed" | "configured";
}) {
  const router = useRouter();
  const toast = useToast();
  const initial = channelDraftsFromLink(link);
  const [pageMode, setPageMode] = useState<ActiveLinkIdentificationMode>(
    initial.page.identificationMode,
  );
  const [pageEnabled, setPageEnabled] = useState(initial.page.enabled);
  const [widgetEnabled, setWidgetEnabled] = useState(initial.widget.enabled);
  const [requiresApproval, setRequiresApproval] = useState(
    link.registrationRequiresApproval === true,
  );
  const [twoFactor, setTwoFactor] = useState(link.registrationTwoFactorRequired === true);
  const [profileModelId, setProfileModelId] = useState(link.profileModelId ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  async function save(): Promise<void> {
    if (
      twoFactor &&
      !link.registrationTwoFactorRequired &&
      !window.confirm(
        "Activer la 2FA obligatoire déconnectera tous les utilisateurs inscrits de cette application. Continuer ?",
      )
    )
      return;
    setPending(true);
    setError(null);
    try {
      const page = { ...initial.page, identificationMode: pageMode };
      const widget = { ...initial.widget };
      if (pageMode === "internal") {
        page.enabled = true;
        widget.enabled = false;
      } else {
        page.enabled = pageEnabled;
        widget.enabled = widgetEnabled;
      }
      const response = await fetch(`/api/links/${link.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channels: {
            page: channelApiPayload(page),
            widget: channelApiPayload(widget),
          },
          ...(requiresApproval !== (link.registrationRequiresApproval === true)
            ? { registrationRequiresApproval: requiresApproval }
            : {}),
          ...(twoFactor !== (link.registrationTwoFactorRequired === true)
            ? { registrationTwoFactorRequired: twoFactor }
            : {}),
          ...(profileModelId !== (link.profileModelId ?? "")
            ? { profileModelId: profileModelId === "" ? null : profileModelId }
            : {}),
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Enregistrement impossible");
      toast.success("Méthode d’identification enregistrée.");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card" style={{ display: "grid", gap: "1rem" }}>
      <div>
        <h1 className="text-title">Méthode d’identification</h1>
        <p className="hint">
          Choisissez comment les visiteurs s’identifient sur la page publique et gérez les
          paramètres des utilisateurs inscrits.
        </p>
      </div>
      {error !== null ? <p className="alert error">{error}</p> : null}

      <fieldset className="field">
        <legend>Canaux</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={pageEnabled || pageMode === "internal"}
            disabled={pageMode === "internal" || !canWrite}
            onChange={(event) => setPageEnabled(event.target.checked)}
          />{" "}
          Page publique
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={widgetEnabled}
            disabled={pageMode === "internal" || !canWrite}
            onChange={(event) => setWidgetEnabled(event.target.checked)}
          />{" "}
          Widget intégrable (identification anonyme)
        </label>
      </fieldset>

      {link.type === "specifique" ? (
        <p className="hint">Identification : utilisateur lié à l’assistant IA (lecture seule).</p>
      ) : (
        <label className="field">
          Identification de la page publique
          <UiSelect
            value={pageMode}
            disabled={!canWrite}
            onChange={(event) => {
              const mode = event.target.value as ActiveLinkIdentificationMode;
              setPageMode(mode);
              if (mode === "internal") {
                setPageEnabled(true);
                setWidgetEnabled(false);
              }
            }}
          >
            <option value="contact">Nom et contact</option>
            <option value="anonymous">Anonyme</option>
            <option value="otp">Code par email (OTP)</option>
            <option value="internal">Interne ONIR-CMS</option>
            <option value="registered">Utilisateur inscrit</option>
          </UiSelect>
        </label>
      )}

      {link.type === "standard" && pageMode === "registered" ? (
        <div className="registration-settings" style={{ display: "grid", gap: "0.75rem" }}>
          <p className="hint" style={{ margin: 0 }}>
            Les utilisateurs s’inscrivent avec email + mot de passe et doivent être actifs sur cette
            application.
          </p>
          <AppProfileModelField value={profileModelId} onChange={setProfileModelId} />
          <label className="check">
            <input
              type="checkbox"
              checked={requiresApproval}
              disabled={!canWrite}
              onChange={(event) => setRequiresApproval(event.target.checked)}
            />{" "}
            Validation par un administrateur requise
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={twoFactor}
              disabled={!canWrite}
              onChange={(event) => setTwoFactor(event.target.checked)}
            />{" "}
            Double authentification obligatoire (code email)
          </label>
          {twoFactor ? (
            <p role="status" className="hint">
              L’activation déconnecte immédiatement toutes les sessions des utilisateurs inscrits de
              cette application. Une connexion avec code email sera obligatoire.
            </p>
          ) : null}
          {smtpStatus === "unavailable" ? (
            <p role="alert" className="alert error">
              Transport email indisponible. Les comptes protégés par la 2FA ne pourront pas se
              connecter avant sa restauration.
            </p>
          ) : null}
          {smtpStatus === "last-failed" ? (
            <p role="alert" className="alert error">
              Le dernier test ou envoi d’authentification SMTP a échoué. Vérifiez et restaurez le
              transport email.
            </p>
          ) : null}
          {smtpStatus === "configured" ? (
            <p className="hint">
              Transport email configuré ; vérifiez sa disponibilité avec un test SMTP.
            </p>
          ) : null}
        </div>
      ) : null}

      {pageMode === "internal" ? (
        <InternalChatAccessField
          linkId={link.id}
          active={channelDraftsFromLink(link).page.identificationMode === "internal"}
          draftActive
        />
      ) : null}

      {canWrite ? (
        <div className="tools">
          <button type="button" className="btn" disabled={pending} onClick={() => void save()}>
            {pending ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
