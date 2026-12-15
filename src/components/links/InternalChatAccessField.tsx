"use client";

import { useEffect, useMemo, useState } from "react";
import { NewBadge } from "@/components/ui/NewBadge";
import { useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import { ROLE_LABELS, ROLES, type Role } from "@/domain/entities/user";

type Member = {
  userId: string;
  email: string;
  name: string | null;
  role: Role;
  roleLabel: string;
  actif: boolean;
};

type Props = {
  linkId: string;
  /** Mode interne réellement enregistré sur le lien. */
  active: boolean;
  /** Mode interne sélectionné dans le brouillon, pas encore enregistré. */
  draftActive?: boolean;
};

function memberLabel(member: Member): string {
  const name = member.name?.trim() ?? "";
  return name === "" ? member.email : name;
}

/** Sélection nominative des utilisateurs d'un assistant interne (ADR-0138). */
export function InternalChatAccessField({ linkId, active, draftActive = false }: Props) {
  const [members, setMembers] = useState<Member[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<"all" | Role>("all");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetch(`/api/links/${linkId}/internal-access`, { cache: "no-store" })
      .then(async (response) => {
        const json = (await response.json()) as {
          members?: Member[];
          grantedUserIds?: string[];
          error?: string;
        };
        if (!response.ok || !Array.isArray(json.members)) {
          throw new Error(json.error ?? "Accès internes indisponibles");
        }
        if (cancelled) return;
        setMembers(json.members);
        setSelected(new Set(json.grantedUserIds ?? []));
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Accès internes indisponibles");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, linkId]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return members.filter((member) => {
      if (role !== "all" && member.role !== role) return false;
      if (needle === "") return true;
      return (
        memberLabel(member).toLowerCase().includes(needle) ||
        member.email.toLowerCase().includes(needle)
      );
    });
  }, [members, role, search]);

  const selectedMembers = members.filter((member) => selected.has(member.userId));

  function toggle(userId: string): void {
    setSaved(false);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  async function save(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/links/${linkId}/internal-access`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userIds: [...selected] }),
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Enregistrement impossible");
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setSaving(false);
    }
  }

  if (!active) {
    return (
      <p className="hint">
        {draftActive
          ? "Enregistrez le chatbot pour configurer les utilisateurs autorisés."
          : "Sélectionnez « Interne ONIR-CMS » dans le canal page pour définir les utilisateurs autorisés."}
      </p>
    );
  }

  return (
    <section className="internal-access-field" aria-labelledby="internal-access-title">
      <div className="chatbot-step-head">
        <h4 id="internal-access-title">
          Accès interne <NewBadge />
        </h4>
        <p className="hint">
          Les administrateurs de l’organisation y ont toujours accès. Les autres utilisateurs
          doivent être sélectionnés nommément.
        </p>
      </div>

      <div className="internal-access-toolbar">
        <input
          type="search"
          placeholder="Rechercher par nom ou email…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <UiSelect value={role} onChange={(event) => setRole(event.target.value as "all" | Role)}>
          <option value="all">Tous les rôles</option>
          {ROLES.map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
        </UiSelect>
      </div>

      {saved ? <p className="alert success">Accès internes enregistrés.</p> : null}
      {loading ? <p className="hint">Chargement des utilisateurs…</p> : null}

      {selectedMembers.length > 0 ? (
        <fieldset className="internal-access-selected">
          <legend className="sr-only">Utilisateurs sélectionnés</legend>
          {selectedMembers.map((member) => (
            <button
              key={member.userId}
              type="button"
              className="internal-access-chip"
              onClick={() => toggle(member.userId)}
              aria-label={`Retirer ${memberLabel(member)}`}
            >
              {memberLabel(member)} <span aria-hidden="true">×</span>
            </button>
          ))}
        </fieldset>
      ) : null}

      {!loading ? (
        <ul className="internal-access-list">
          {filtered.map((member) => {
            const checked = selected.has(member.userId);
            return (
              <li key={member.userId}>
                <label className={member.actif ? "" : "is-inactive"}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!member.actif}
                    onChange={() => toggle(member.userId)}
                  />
                  <span className="internal-access-avatar" aria-hidden="true">
                    {memberLabel(member).slice(0, 2).toUpperCase()}
                  </span>
                  <span className="internal-access-identity">
                    <strong>{memberLabel(member)}</strong>
                    <span>{member.email}</span>
                  </span>
                  <span className="badge muted">{member.roleLabel}</span>
                  {member.actif ? null : <span className="badge orange">inactif</span>}
                </label>
              </li>
            );
          })}
        </ul>
      ) : null}

      {!loading && filtered.length === 0 ? (
        <p className="hint">Aucun utilisateur ne correspond à cette recherche.</p>
      ) : null}

      <div className="internal-access-actions">
        <span className="hint">{selected.size} utilisateur(s) sélectionné(s)</span>
        <button
          type="button"
          className="btn small"
          disabled={saving || loading}
          onClick={() => void save()}
        >
          {saving ? "Enregistrement…" : "Enregistrer les accès"}
        </button>
      </div>
    </section>
  );
}
