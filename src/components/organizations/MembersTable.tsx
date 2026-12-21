"use client";

import { useState } from "react";
import type { MemberDto } from "@/application/use-cases/organizations/manage-members";
import { confirmDialog } from "@/components/ui/confirm";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import { ROLE_LABELS, ROLES, type Role } from "@/domain/entities/user";

/** Membres d'une organisation : ajout, changement de rôle, retrait. */
export function AddMemberForm({
  organizationId,
  onDone,
  onCancel,
}: {
  organizationId: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("lecteur");
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const [pending, setPending] = useState(false);

  const add = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/organizations/${organizationId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Ajout impossible");
        return;
      }
      toast.success("Membre ajouté.");
      onDone();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setPending(false);
    }
  };

  return (
    <div>
      {error !== null ? <p className="alert error">{error}</p> : null}
      <p className="hint" style={{ marginBottom: "1rem" }}>
        Rattachez un compte existant. Pour créer un nouveau compte, utilisez l’onglet Utilisateurs.
      </p>
      <label className="field">
        Email
        <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="field">
        Rôle
        <UiSelect value={role} onChange={(event) => setRole(event.target.value as Role)}>
          {ROLES.map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
        </UiSelect>
      </label>
      <div className="tools" style={{ marginTop: "1rem" }}>
        <button
          type="button"
          className="btn small"
          disabled={pending || email.trim() === ""}
          onClick={() => void add()}
        >
          {pending ? "Enregistrement…" : "Ajouter le membre"}
        </button>
        <button type="button" className="btn ghost small" disabled={pending} onClick={onCancel}>
          Annuler
        </button>
      </div>
    </div>
  );
}

export function MembersTable({
  organizationId,
  initialMembers,
  onAddMember,
}: {
  organizationId: string;
  initialMembers: MemberDto[];
  onAddMember?: () => void;
}) {
  const [members, setMembers] = useState<MemberDto[]>(initialMembers);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  const refresh = async (): Promise<void> => {
    const response = await fetch(`/api/organizations/${organizationId}/members`, {
      cache: "no-store",
    });
    if (response.ok) {
      const json = (await response.json()) as { members: MemberDto[] };
      setMembers(json.members);
    }
  };

  const changeRole = async (userId: string, next: Role): Promise<void> => {
    setError(null);
    try {
      const response = await fetch(`/api/organizations/${organizationId}/members/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: next }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Changement impossible");
        return;
      }
      await refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    }
  };

  const remove = async (member: MemberDto): Promise<void> => {
    if (!(await confirmDialog(`Retirer ${member.email} de cette organisation ?`))) return;
    setError(null);
    try {
      const response = await fetch(
        `/api/organizations/${organizationId}/members/${member.userId}`,
        { method: "DELETE" },
      );
      const json = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Retrait impossible");
        return;
      }
      await refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    }
  };

  return (
    <div>
      {error !== null ? <p className="alert error">{error}</p> : null}
      {onAddMember !== undefined ? (
        <div className="tools" style={{ marginBottom: "1rem" }}>
          <button type="button" className="btn small" onClick={onAddMember}>
            Ajouter un membre
          </button>
        </div>
      ) : null}

      <div className="table-scroll">
        <table className="table table-cards">
          <thead>
            <tr>
              <th>Email</th>
              <th>Rôle</th>
              <th>Compte</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.userId}>
                <td>{member.email}</td>
                <td>
                  <UiSelect
                    value={member.role}
                    onChange={(event) => void changeRole(member.userId, event.target.value as Role)}
                  >
                    {ROLES.map((value) => (
                      <option key={value} value={value}>
                        {ROLE_LABELS[value]}
                      </option>
                    ))}
                  </UiSelect>
                </td>
                <td>
                  <span className={`badge ${member.actif ? "" : "muted"}`}>
                    {member.isSuperAdmin ? "super-admin" : member.actif ? "actif" : "inactif"}
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    className="btn danger ghost small"
                    onClick={() => void remove(member)}
                  >
                    Retirer
                  </button>
                </td>
              </tr>
            ))}
            {members.length === 0 ? (
              <tr>
                <td colSpan={4}>Aucun membre.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
