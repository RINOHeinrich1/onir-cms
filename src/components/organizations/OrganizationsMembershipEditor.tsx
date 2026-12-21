"use client";

import { UiSelect } from "@/components/ui/UiSelect";
import { ROLE_LABELS, ROLES, type Role } from "@/domain/entities/user";

export type MembershipValue = { organizationId: string; role: Role };
export type OrganizationOption = { id: string; name: string };

export function OrganizationsMembershipEditor({
  organizations,
  value,
  onChange,
  disabled = false,
  allowMultiple = true,
  allowEmpty = false,
}: {
  organizations: OrganizationOption[];
  value: MembershipValue[];
  onChange: (next: MembershipValue[]) => void;
  disabled?: boolean;
  allowMultiple?: boolean;
  allowEmpty?: boolean;
}) {
  const selectedIds = new Set(value.map((item) => item.organizationId));
  const available = organizations.filter((org) => !selectedIds.has(org.id));

  const add = (organizationId: string): void => {
    if (organizationId === "" || selectedIds.has(organizationId)) return;
    onChange([...value, { organizationId, role: "lecteur" }]);
  };

  const updateRole = (organizationId: string, role: Role): void => {
    onChange(
      value.map((item) => (item.organizationId === organizationId ? { ...item, role } : item)),
    );
  };

  const remove = (organizationId: string): void => {
    if (!allowEmpty && value.length <= 1) return;
    onChange(value.filter((item) => item.organizationId !== organizationId));
  };

  return (
    <div className="field">
      <span>Organisations et rôles</span>
      {value.length === 0 ? (
        <p className="hint">
          {allowEmpty
            ? "Aucune organisation sélectionnée. Ajoutez-en une pour pouvoir créer l’utilisateur."
            : "Au moins une organisation est obligatoire."}
        </p>
      ) : (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Organisation</th>
                <th>Rôle</th>
                <th aria-label="Action" />
              </tr>
            </thead>
            <tbody>
              {value.map((item) => {
                const org = organizations.find((candidate) => candidate.id === item.organizationId);
                return (
                  <tr key={item.organizationId}>
                    <td>{org?.name ?? item.organizationId}</td>
                    <td>
                      <UiSelect
                        value={item.role}
                        disabled={disabled}
                        portal
                        aria-label={`Rôle pour ${org?.name ?? item.organizationId}`}
                        onChange={(event) =>
                          updateRole(item.organizationId, event.target.value as Role)
                        }
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABELS[role]}
                          </option>
                        ))}
                      </UiSelect>
                    </td>
                    <td>
                      {allowMultiple ? (
                        <button
                          type="button"
                          className="btn danger ghost small"
                          disabled={disabled || (!allowEmpty && value.length <= 1)}
                          onClick={() => remove(item.organizationId)}
                        >
                          Retirer
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {allowMultiple && !disabled ? (
        <div className="tools" style={{ marginTop: "0.75rem" }}>
          <UiSelect
            value=""
            aria-label="Ajouter une organisation"
            onChange={(event) => add(event.target.value)}
          >
            <option value="">Ajouter une organisation…</option>
            {available.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </UiSelect>
        </div>
      ) : null}
    </div>
  );
}
