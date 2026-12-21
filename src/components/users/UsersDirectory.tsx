"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  type MembershipValue,
  OrganizationsMembershipEditor,
} from "@/components/organizations/OrganizationsMembershipEditor";
import { FloatingMenu } from "@/components/ui/FloatingMenu";
import { Modal } from "@/components/ui/Modal";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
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

function UserIcon() {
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
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" strokeLinecap="round" />
    </svg>
  );
}

export function UsersDirectory({
  initialUsers,
  organizations,
  activeOrganizationId,
  initialOrganizationId = null,
  isSuperAdmin,
  canCreate,
}: {
  initialUsers: DirectoryUser[];
  organizations: { id: string; name: string }[];
  activeOrganizationId: string | null;
  initialOrganizationId?: string | null;
  isSuperAdmin: boolean;
  canCreate: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [filterOrganizationId, setFilterOrganizationId] = useState(
    isSuperAdmin
      ? (initialOrganizationId ?? "")
      : (initialOrganizationId ?? activeOrganizationId ?? ""),
  );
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
  const visibleUsers =
    filterOrganizationId === ""
      ? users
      : users.filter((user) =>
          user.memberships.some((membership) => membership.organizationId === filterOrganizationId),
        );
  const filteredOrganization = organizations.find((org) => org.id === filterOrganizationId) ?? null;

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
      <div className="tools" style={{ marginBottom: "1rem", alignItems: "flex-end" }}>
        {canCreate && defaultOrgId !== null ? (
          <button type="button" className="btn small" onClick={openCreate}>
            Créer un utilisateur
          </button>
        ) : null}
        {organizations.length > 0 ? (
          <label className="field" style={{ maxWidth: "24rem", marginBottom: 0 }}>
            <span>
              Filtrer par organisation
              {filteredOrganization !== null && isSuperAdmin ? (
                <button
                  type="button"
                  className="link-button"
                  style={{ marginLeft: "0.75rem" }}
                  onClick={() => setFilterOrganizationId("")}
                >
                  Retirer le filtre
                </button>
              ) : null}
            </span>
            <UiSelect
              value={filterOrganizationId}
              aria-label="Filtrer par organisation"
              disabled={!isSuperAdmin}
              onChange={(event) => setFilterOrganizationId(event.target.value)}
            >
              <option value="">Toutes les organisations</option>
              {organizations.map((organization) => (
                <option key={organization.id} value={organization.id}>
                  {organization.name}
                </option>
              ))}
            </UiSelect>
          </label>
        ) : null}
      </div>

      <ul className="data-fiche-list">
        {visibleUsers.map((user) => {
          const mainContent = (
            <div className="data-fiche-main">
              <div
                className="data-fiche-thumb"
                style={{
                  display: "grid",
                  placeItems: "center",
                  background: "var(--surface)",
                  color: "var(--fg-muted)",
                }}
              >
                <UserIcon />
              </div>
              <div className="data-fiche-card-body">
                <div className="data-fiche-card-head">
                  <h3 title={user.email}>{user.email}</h3>
                  <div className="data-fiche-badges">
                    <span className={`badge ${user.actif ? "" : "muted"}`}>
                      {user.actif ? "actif" : "inactif"}
                    </span>
                    {user.isSuperAdmin ? <span className="badge">super-admin</span> : null}
                    {user.mustChangePassword ? (
                      <span className="badge orange">mot de passe à changer</span>
                    ) : null}
                  </div>
                </div>
                <div className="data-fiche-badges" style={{ marginTop: "0.55rem" }}>
                  {user.memberships.map((membership) => (
                    <span key={membership.organizationId} className="badge muted">
                      {membership.organizationName} — {ROLE_LABELS[membership.role]}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          );
          return (
            <li key={user.userId} className="data-fiche-card">
              {isSuperAdmin ? (
                <button
                  type="button"
                  style={{
                    border: 0,
                    background: "transparent",
                    padding: 0,
                    textAlign: "left",
                    font: "inherit",
                    color: "inherit",
                    cursor: "pointer",
                    minWidth: 0,
                  }}
                  onClick={() => openEdit(user)}
                >
                  {mainContent}
                </button>
              ) : (
                mainContent
              )}
              {isSuperAdmin ? (
                <div className="data-fiche-actions">
                  <FloatingMenu label={`Actions pour ${user.email}`}>
                    <button type="button" onClick={() => openEdit(user)}>
                      Modifier
                    </button>
                    <button type="button" onClick={() => void toggleActif(user)}>
                      {user.actif ? "Désactiver" : "Activer"}
                    </button>
                  </FloatingMenu>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {visibleUsers.length === 0 ? (
        <p className="hint">
          {filteredOrganization === null
            ? "Aucun utilisateur."
            : `Aucun utilisateur dans l’organisation « ${filteredOrganization.name} ».`}
        </p>
      ) : null}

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
    </section>
  );
}
