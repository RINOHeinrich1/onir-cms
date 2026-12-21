"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { confirmDialog } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/Modal";
import { useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import type { Organization } from "@/domain/entities/organization";
import { OrganizationForm } from "./OrganizationForm";

type ProfileOption = { id: string; name: string; active: boolean };
type OrganizationRow = Organization & { membersCount?: number };

function OrganizationIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path
        d="M4 21V7l8-4 8 4v14M9 21v-5h6v5M8 10h.01M12 10h.01M16 10h.01M8 13h.01M12 13h.01M16 13h.01"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function OrganizationsAdminTable({
  initialOrganizations,
  isSuperAdmin,
  activeOrganizationId,
  onOpenMembers,
}: {
  initialOrganizations: OrganizationRow[];
  isSuperAdmin: boolean;
  activeOrganizationId: string | null;
  onOpenMembers?: (organizationId: string, mode?: "membres" | "ajouter" | "invitations") => void;
}) {
  const router = useRouter();
  const [organizations, setOrganizations] = useState<OrganizationRow[]>(initialOrganizations);
  const [creating, setCreating] = useState(false);
  const [profiles, setProfiles] = useState<ProfileOption[]>([]);
  const [profileOrg, setProfileOrg] = useState<OrganizationRow | null>(null);
  const [profileId, setProfileId] = useState("");
  const [profilePending, setProfilePending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  useEffect(() => {
    if (!isSuperAdmin) return;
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
  }, [isSuperAdmin]);

  const setSuspended = async (organization: Organization, suspended: boolean): Promise<void> => {
    setError(null);
    try {
      const response = await fetch(`/api/organizations/${organization.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suspended }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Action impossible");
        return;
      }
      setOrganizations((current) =>
        current.map((item) =>
          item.id === organization.id
            ? { ...item, suspendedAt: suspended ? new Date().toISOString() : null }
            : item,
        ),
      );
      router.refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    }
  };

  const openProfileModal = (organization: OrganizationRow): void => {
    setProfileOrg(organization);
    setProfileId(organization.limitProfileId ?? profiles[0]?.id ?? "");
  };

  const applyProfile = async (): Promise<void> => {
    if (profileOrg === null || profileId === "") return;
    const profile = profiles.find((entry) => entry.id === profileId);
    if (profile === undefined) return;
    const confirmed = await confirmDialog(
      `Appliquer le profil « ${profile.name} » à l’organisation « ${profileOrg.name} » ?`,
      { title: "Changer le profil de limites", confirmLabel: "Appliquer", danger: false },
    );
    if (!confirmed) return;
    setProfilePending(true);
    setError(null);
    try {
      const response = await fetch(`/api/organizations/${profileOrg.id}/limit-profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Application du profil impossible");
        return;
      }
      setOrganizations((current) =>
        current.map((item) =>
          item.id === profileOrg.id ? { ...item, limitProfileId: profileId } : item,
        ),
      );
      setProfileOrg(null);
      router.refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setProfilePending(false);
    }
  };

  const closeMenu = (event: React.MouseEvent<HTMLElement>): void => {
    const details = event.currentTarget.closest("details");
    if (details !== null) details.open = false;
  };

  return (
    <div>
      {error !== null ? <p className="alert error">{error}</p> : null}
      {isSuperAdmin ? (
        <div className="tools" style={{ marginBottom: "1.5rem" }}>
          <button type="button" className="btn small" onClick={() => setCreating(true)}>
            Nouvelle organisation
          </button>
        </div>
      ) : null}

      <div className="data-models-grid">
        {organizations.map((organization) => {
          const profile = profiles.find((entry) => entry.id === organization.limitProfileId);
          return (
            <article key={organization.id} className="data-model-card">
              <Link
                className="data-model-card-main"
                href={`/parametres-compte?tab=utilisateurs&sub=comptes&organisation=${organization.id}`}
              >
                <span className="data-model-icon default">
                  <OrganizationIcon />
                </span>
                <span className="data-model-copy">
                  <strong>
                    {organization.name}
                    {organization.id === activeOrganizationId ? (
                      <span className="badge" style={{ marginLeft: "0.5rem" }}>
                        active
                      </span>
                    ) : null}
                  </strong>
                  <span>
                    {organization.suspendedAt === null ? "Active" : "Suspendue"} ·{" "}
                    {organization.membersCount ?? 0} membre
                    {(organization.membersCount ?? 0) > 1 ? "s" : ""}
                    {isSuperAdmin && organization.limitProfileId !== null
                      ? ` · Profil : ${profile?.name ?? "—"}`
                      : ""}
                  </span>
                </span>
              </Link>
              <details className="data-model-menu">
                <summary aria-label={`Actions pour ${organization.name}`}>⋯</summary>
                <div className="data-model-menu-panel">
                  {onOpenMembers !== undefined ? (
                    <>
                      <button
                        type="button"
                        onClick={(event) => {
                          closeMenu(event);
                          onOpenMembers(organization.id, "ajouter");
                        }}
                      >
                        Ajouter un membre
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          closeMenu(event);
                          onOpenMembers(organization.id, "membres");
                        }}
                      >
                        Gérer les membres
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          closeMenu(event);
                          onOpenMembers(organization.id, "invitations");
                        }}
                      >
                        Invitations
                      </button>
                    </>
                  ) : null}
                  {isSuperAdmin ? (
                    <>
                      <button
                        type="button"
                        onClick={(event) => {
                          closeMenu(event);
                          openProfileModal(organization);
                        }}
                      >
                        Profil de limites
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          closeMenu(event);
                          void setSuspended(organization, organization.suspendedAt === null);
                        }}
                      >
                        {organization.suspendedAt === null ? "Suspendre" : "Réactiver"}
                      </button>
                    </>
                  ) : null}
                </div>
              </details>
            </article>
          );
        })}
      </div>
      {organizations.length === 0 ? <p className="hint">Aucune organisation.</p> : null}

      {isSuperAdmin && creating ? (
        <Modal title="Nouvelle organisation" onClose={() => setCreating(false)}>
          <OrganizationForm
            onCreated={() => {
              setCreating(false);
              router.refresh();
            }}
            onClose={() => setCreating(false)}
          />
        </Modal>
      ) : null}

      {profileOrg !== null ? (
        <Modal
          title={`Profil de limites — ${profileOrg.name}`}
          onClose={() => {
            if (!profilePending) setProfileOrg(null);
          }}
        >
          <p className="hint" style={{ marginBottom: "1rem" }}>
            Choisissez le profil de limites appliqué à cette organisation.
          </p>
          <label className="field">
            Profil de limites
            <UiSelect
              value={profileId}
              onChange={(event) => setProfileId(event.target.value)}
              disabled={profilePending}
            >
              <option value="">— Aucun profil —</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                  {profile.active ? "" : " (inactif)"}
                </option>
              ))}
            </UiSelect>
          </label>
          <div className="tools" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn small"
              disabled={profilePending || profileId === ""}
              onClick={() => void applyProfile()}
            >
              {profilePending ? "Application…" : "Appliquer le profil"}
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
