"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  type InvitationDto,
  InvitationsManager,
} from "@/components/invitations/InvitationsManager";
import {
  type MembershipValue,
  OrganizationsMembershipEditor,
} from "@/components/organizations/OrganizationsMembershipEditor";
import { Modal } from "@/components/ui/Modal";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { ROLE_LABELS, type Role } from "@/domain/entities/user";

export type DirectoryMembership = { organizationId: string; organizationName: string; role: Role };
export type DirectoryUser = {
  userId: string;
  email: string;
  isSuperAdmin: boolean;
  actif: boolean;
  mustChangePassword: boolean;
  memberships: DirectoryMembership[];
};

export function UsersDirectory({
  initialUsers,
  organizations,
  activeOrganizationId,
  isSuperAdmin,
  canCreate,
  invitations,
  canInvite,
}: {
  initialUsers: DirectoryUser[];
  organizations: { id: string; name: string }[];
  activeOrganizationId: string | null;
  isSuperAdmin: boolean;
  canCreate: boolean;
  invitations: InvitationDto[];
  canInvite: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [memberships, setMemberships] = useState<MembershipValue[]>([]);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const [pending, setPending] = useState(false);

  const defaultOrgId = activeOrganizationId ?? organizations[0]?.id ?? null;
  const users = useMemo(() => initialUsers, [initialUsers]);

  const openCreate = (): void => {
    const initial =
      defaultOrgId === null ? [] : [{ organizationId: defaultOrgId, role: "lecteur" as Role }];
    setEmail("");
    setPassword("");
    setMemberships(initial);
    setError(null);
    setOpen(true);
  };

  const submit = async (): Promise<void> => {
    if (memberships.length === 0) {
      setError("Sélectionnez au moins une organisation");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          role: memberships[0]?.role ?? "lecteur",
          memberships,
        }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Création impossible");
        return;
      }
      toast.success("Utilisateur créé.");
      setOpen(false);
      router.refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setPending(false);
    }
  };

  return (
    <section>
      <div className="tools" style={{ marginBottom: "1rem" }}>
        {canCreate && defaultOrgId !== null ? (
          <button type="button" className="btn small" onClick={openCreate}>
            Créer un utilisateur
          </button>
        ) : null}
        {canInvite ? (
          <button type="button" className="btn ghost small" onClick={() => setInviteOpen(true)}>
            Inviter un utilisateur
          </button>
        ) : null}
      </div>
      <div className="table-scroll">
        <table className="table table-cards">
          <thead>
            <tr>
              <th>Email</th>
              <th>Organisations et rôles</th>
              <th>Statut</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.userId}>
                <td>
                  {user.email}
                  {user.isSuperAdmin ? (
                    <span className="badge" style={{ marginLeft: "0.5rem" }}>
                      super-admin
                    </span>
                  ) : null}
                </td>
                <td>
                  <div className="tools">
                    {user.memberships.map((membership) => (
                      <span key={membership.organizationId} className="badge muted">
                        {membership.organizationName} — {ROLE_LABELS[membership.role]}
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  <span className={`badge ${user.actif ? "" : "muted"}`}>
                    {user.actif ? "actif" : "inactif"}
                  </span>
                  {user.mustChangePassword ? (
                    <span className="badge orange" style={{ marginLeft: "0.5rem" }}>
                      mot de passe à changer
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
            {users.length === 0 ? (
              <tr>
                <td colSpan={3}>Aucun utilisateur.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {open ? (
        <Modal
          title="Créer un utilisateur"
          onClose={() => {
            if (!pending) setOpen(false);
          }}
        >
          {error !== null ? <p className="alert error">{error}</p> : null}
          <label className="field">
            Email
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="field" htmlFor="new-user-password">
            Mot de passe temporaire
            <PasswordInput
              id="new-user-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <span className="hint">
              8 caractères minimum ; changement obligatoire à la première connexion.
            </span>
          </label>
          <OrganizationsMembershipEditor
            organizations={organizations}
            value={memberships}
            onChange={setMemberships}
            disabled={!isSuperAdmin}
            allowMultiple={isSuperAdmin}
          />
          <div className="tools" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn small"
              disabled={pending || email.trim() === "" || password === ""}
              onClick={() => void submit()}
            >
              {pending ? "Création…" : "Créer l’utilisateur"}
            </button>
          </div>
        </Modal>
      ) : null}

      {inviteOpen ? (
        <Modal title="Inviter un utilisateur" onClose={() => setInviteOpen(false)} wide>
          <InvitationsManager
            key={`invite:${isSuperAdmin ? "super" : (activeOrganizationId ?? "none")}`}
            initialInvitations={invitations}
            organizations={organizations}
            isSuperAdmin={isSuperAdmin}
            activeOrganizationId={activeOrganizationId}
            defaultOrganizationId={isSuperAdmin ? null : activeOrganizationId}
          />
        </Modal>
      ) : null}
    </section>
  );
}
