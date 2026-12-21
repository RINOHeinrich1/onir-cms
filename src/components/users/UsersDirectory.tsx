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
  const [editing, setEditing] = useState<DirectoryUser | null>(null);
  const [editPassword, setEditPassword] = useState("");
  const [editActif, setEditActif] = useState(true);
  const [editMemberships, setEditMemberships] = useState<MembershipValue[]>([]);
  const [editPending, setEditPending] = useState(false);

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

  const closeMenu = (event: React.MouseEvent<HTMLElement>): void => {
    const details = event.currentTarget.closest("details");
    if (details !== null) details.open = false;
  };

  const openEdit = (user: DirectoryUser): void => {
    setEditing(user);
    setEditPassword("");
    setEditActif(user.actif);
    setEditMemberships(
      user.memberships.map((membership) => ({
        organizationId: membership.organizationId,
        role: membership.role,
      })),
    );
    setError(null);
  };

  const patchUser = async (userId: string, payload: Record<string, unknown>): Promise<boolean> => {
    setError(null);
    try {
      const response = await fetch(`/api/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Modification impossible");
        return false;
      }
      return true;
    } catch {
      setError("Erreur réseau, veuillez réessayer");
      return false;
    }
  };

  const toggleActif = async (user: DirectoryUser): Promise<void> => {
    if (await patchUser(user.userId, { actif: !user.actif })) {
      toast.success(user.actif ? "Utilisateur désactivé." : "Utilisateur activé.");
      router.refresh();
    }
  };

  const submitEdit = async (): Promise<void> => {
    if (editing === null) return;
    if (editMemberships.length === 0) {
      setError("Sélectionnez au moins une organisation");
      return;
    }
    setEditPending(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        actif: editActif,
        memberships: editMemberships,
        role: editMemberships[0]?.role ?? "lecteur",
      };
      if (editPassword !== "") payload.password = editPassword;
      if (await patchUser(editing.userId, payload)) {
        toast.success("Utilisateur modifié.");
        setEditing(null);
        router.refresh();
      }
    } finally {
      setEditPending(false);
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
              {isSuperAdmin ? <th aria-label="Actions" /> : null}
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
                {isSuperAdmin ? (
                  <td>
                    <details className="data-model-menu">
                      <summary aria-label={`Actions pour ${user.email}`}>⋯</summary>
                      <div className="data-model-menu-panel">
                        <button
                          type="button"
                          onClick={(event) => {
                            closeMenu(event);
                            openEdit(user);
                          }}
                        >
                          Modifier
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            closeMenu(event);
                            void toggleActif(user);
                          }}
                        >
                          {user.actif ? "Désactiver" : "Activer"}
                        </button>
                      </div>
                    </details>
                  </td>
                ) : null}
              </tr>
            ))}
            {users.length === 0 ? (
              <tr>
                <td colSpan={isSuperAdmin ? 4 : 3}>Aucun utilisateur.</td>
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

      {editing !== null ? (
        <Modal
          title={`Modifier ${editing.email}`}
          onClose={() => {
            if (!editPending) setEditing(null);
          }}
        >
          {error !== null ? <p className="alert error">{error}</p> : null}
          <label className="field">
            Email
            <input type="email" value={editing.email} disabled />
          </label>
          <label className="field" htmlFor="edit-user-password">
            Nouveau mot de passe (optionnel)
            <PasswordInput
              id="edit-user-password"
              value={editPassword}
              onChange={(event) => setEditPassword(event.target.value)}
            />
            <span className="hint">
              8 caractères minimum ; changement obligatoire à la prochaine connexion.
            </span>
          </label>
          <label className="field">
            <span>
              <input
                type="checkbox"
                checked={editActif}
                onChange={(event) => setEditActif(event.target.checked)}
              />{" "}
              Compte actif
            </span>
          </label>
          <OrganizationsMembershipEditor
            organizations={organizations}
            value={editMemberships}
            onChange={setEditMemberships}
            allowMultiple
          />
          <div className="tools" style={{ marginTop: "1rem" }}>
            <button
              type="button"
              className="btn small"
              disabled={editPending}
              onClick={() => void submitEdit()}
            >
              {editPending ? "Enregistrement…" : "Enregistrer"}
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
