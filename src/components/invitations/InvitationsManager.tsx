"use client";

import Link from "next/link";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { confirmDialog } from "@/components/ui/confirm";
import { useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import type { InvitationStatus } from "@/domain/entities/invitation";
import { ROLE_LABELS, ROLES, type Role } from "@/domain/entities/user";

export type InvitationDto = {
  id: string;
  organizationId: string | null;
  organizationName: string | null;
  role: Role;
  invitedByEmail: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  url: string | null;
  status: InvitationStatus;
};

type OrganizationOption = { id: string; name: string };
type ProfileOption = { id: string; name: string; description: string; active: boolean };
type CreateResponse = { invitation?: InvitationDto; error?: string };

const STATUS_LABELS: Record<InvitationStatus, string> = {
  pending: "En attente",
  accepted: "Acceptée",
  revoked: "Révoquée",
  expired: "Expirée",
};

const STATUS_CLASS: Record<InvitationStatus, string> = {
  pending: "badge orange",
  accepted: "badge",
  revoked: "badge muted",
  expired: "badge warn",
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function InvitationsManager({
  initialInvitations,
  organizations,
  isSuperAdmin,
  activeOrganizationId,
  defaultOrganizationId,
}: {
  initialInvitations: InvitationDto[];
  organizations: OrganizationOption[];
  isSuperAdmin: boolean;
  activeOrganizationId: string | null;
  defaultOrganizationId?: string | null;
}) {
  const initialOrganizationId =
    defaultOrganizationId === undefined
      ? (activeOrganizationId ?? "")
      : (defaultOrganizationId ?? "");
  const [invitations, setInvitations] = useState(initialInvitations);
  const [role, setRole] = useState<Role>(initialOrganizationId === "" ? "admin" : "lecteur");
  const [organizationId, setOrganizationId] = useState(initialOrganizationId);
  const [profiles, setProfiles] = useState<ProfileOption[]>([]);
  const [profileId, setProfileId] = useState("");
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!isSuperAdmin || organizationId !== "") return;
    let active = true;
    void fetch("/api/platform/limit-profiles", { cache: "no-store" })
      .then(async (response) => {
        const json = (await response.json()) as { profiles?: ProfileOption[]; error?: string };
        if (!response.ok) throw new Error(json.error ?? "Profils indisponibles");
        if (active) setProfiles(json.profiles ?? []);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Profils indisponibles");
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, organizationId]);

  const onOrganizationChange = (value: string): void => {
    setOrganizationId(value);
    if (value === "") setRole("admin");
    setProfileId("");
  };

  const onCreate = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (organizationId === "" && profileId === "") {
      setError("Choisissez un profil de limites");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          role,
          limitProfileId: organizationId === "" ? profileId : undefined,
        }),
      });
      const json = (await response.json()) as CreateResponse;
      if (!response.ok || json.invitation === undefined) {
        setError(json.error ?? "Création impossible");
        return;
      }
      setInvitations((current) => [json.invitation as InvitationDto, ...current]);
      setRole(organizationId === "" ? "admin" : "lecteur");
      setProfileId("");
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setPending(false);
    }
  };

  const onCopy = async (invitation: InvitationDto): Promise<void> => {
    if (invitation.url === null) return;
    try {
      await navigator.clipboard.writeText(invitation.url);
      setCopied(invitation.id);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setError("Copie impossible — sélectionnez le lien manuellement");
    }
  };

  const onRevoke = async (invitation: InvitationDto): Promise<void> => {
    if (!(await confirmDialog("Révoquer cette invitation ? Le lien ne fonctionnera plus."))) return;
    setError(null);
    try {
      const response = await fetch(`/api/invitations/${invitation.id}`, { method: "DELETE" });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Révocation impossible");
        return;
      }
      setInvitations((current) =>
        current.map((item) =>
          item.id === invitation.id
            ? { ...item, status: "revoked", revokedAt: new Date().toISOString() }
            : item,
        ),
      );
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    }
  };

  return (
    <>
      <form className="form card" onSubmit={onCreate} noValidate>
        <h3>Nouvelle invitation</h3>
        {error !== null ? <p className="alert error">{error}</p> : null}

        {isSuperAdmin ? (
          <label className="field">
            Organisation
            <UiSelect
              name="organizationId"
              value={organizationId}
              onChange={(event) => onOrganizationChange(event.target.value)}
            >
              <option value="">Aucune — organisation personnelle admin</option>
              {organizations.map((organization) => (
                <option key={organization.id} value={organization.id}>
                  {organization.name}
                </option>
              ))}
            </UiSelect>
            <span className="hint">
              Sans organisation, l&apos;invité devient admin de sa propre organisation.
            </span>
          </label>
        ) : null}

        {isSuperAdmin && organizationId === "" ? (
          <label className="field">
            Profil de limites
            <UiSelect
              name="limitProfileId"
              value={profileId}
              onChange={(event) => setProfileId(event.target.value)}
            >
              <option value="">— Choisir un profil —</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                  {profile.active ? "" : " (inactif)"}
                </option>
              ))}
            </UiSelect>
            <span className="hint">
              Le profil pilote les limites, les ressources IA et les défauts.{" "}
              <Link href="/profils">Gérer les profils</Link>.
            </span>
          </label>
        ) : null}

        <label className="field">
          Rôle
          <UiSelect
            name="role"
            value={role}
            onChange={(event) => setRole(event.target.value as Role)}
            disabled={organizationId === ""}
          >
            {ROLES.map((value) => (
              <option key={value} value={value}>
                {ROLE_LABELS[value]}
              </option>
            ))}
          </UiSelect>
        </label>

        <div className="tools">
          <button
            type="submit"
            className="btn small"
            disabled={pending || (isSuperAdmin && organizationId === "" && profileId === "")}
          >
            {pending ? "Création…" : "Créer le lien"}
          </button>
        </div>
      </form>

      <div className="table-scroll">
        <table className="table table-cards">
          <thead>
            <tr>
              <th>Organisation</th>
              <th>Rôle</th>
              <th>Statut</th>
              <th>Expire le</th>
              <th>Invité par</th>
              <th>Lien</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {invitations.length === 0 ? (
              <tr>
                <td colSpan={7} className="hint">
                  Aucune invitation pour le moment.
                </td>
              </tr>
            ) : (
              invitations.map((invitation) => (
                <tr key={invitation.id}>
                  <td data-label="Organisation">
                    {invitation.organizationName ?? "Organisation personnelle"}
                  </td>
                  <td data-label="Rôle">{ROLE_LABELS[invitation.role]}</td>
                  <td data-label="Statut">
                    <span className={STATUS_CLASS[invitation.status]}>
                      {STATUS_LABELS[invitation.status]}
                    </span>
                  </td>
                  <td data-label="Expire le">{formatDate(invitation.expiresAt)}</td>
                  <td data-label="Invité par">{invitation.invitedByEmail}</td>
                  <td data-label="Lien">
                    {invitation.status === "pending" && invitation.url !== null ? (
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => void onCopy(invitation)}
                      >
                        {copied === invitation.id ? "Copié" : "Copier le lien"}
                      </button>
                    ) : (
                      <span className="hint">—</span>
                    )}
                  </td>
                  <td data-label="Actions" className="cell-actions">
                    {invitation.status === "pending" ? (
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => void onRevoke(invitation)}
                      >
                        Révoquer
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
