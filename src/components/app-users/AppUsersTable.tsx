"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { confirmDialog } from "@/components/ui/confirm";
import { FilterMenu, type FilterMenuSection } from "@/components/ui/FilterMenu";
import { Modal } from "@/components/ui/Modal";
import { Pagination } from "@/components/ui/Pagination";
import { SearchInput } from "@/components/ui/SearchInput";
import { useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import { usePagination } from "@/components/ui/use-pagination";

import { AppUser360Modal } from "./AppUser360Modal";
import { AppUserForm } from "./AppUserForm";
import { AppUserRegistrationsModal } from "./AppUserRegistrationsModal";
import { groupAppUsers } from "./app-user-grouping";
import type { AppUserDto } from "./types";

/** Table des utilisateurs + opérations CRUD (écriture admin/marketeur). */
export function AppUsersTable({
  initialAppUsers,
  links = [],
  selectedLinkId = "",
  filterAppUserId,
  origine,
  linkLabels,
  canWrite,
}: {
  initialAppUsers: AppUserDto[];
  links?: { id: string; label: string }[];
  selectedLinkId?: string;
  filterAppUserId?: string | null;
  origine: readonly string[];
  linkLabels: string[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [editing, setEditing] = useState<AppUserDto | null>(null);
  const [creating, setCreating] = useState(false);
  const [fiche360Id, setFiche360Id] = useState<string | null>(null);
  const [registrationsUser, setRegistrationsUser] = useState<AppUserDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [groupSearch, setGroupSearch] = useState("");
  const grouped = false;
  const groupQuery = groupSearch.trim().toLocaleLowerCase("fr");
  const query = search.trim().toLocaleLowerCase("fr");
  useToastOnMessage(error);

  // Filtre « ?utilisateur=<id> » : n'affiche que l’utilisateur ciblé.
  const focused =
    filterAppUserId === undefined || filterAppUserId === null
      ? null
      : (initialAppUsers.find((appUser) => appUser.id === filterAppUserId) ?? null);
  const visible = (focused === null ? initialAppUsers : [focused]).filter((appUser) => {
    if (query === "") return true;
    return [appUser.nom, appUser.prenom, appUser.email]
      .join(" ")
      .toLocaleLowerCase("fr")
      .includes(query);
  });
  const groups = groupAppUsers(initialAppUsers);
  const visibleGroups =
    groupQuery === ""
      ? groups
      : groups.filter((group) => group.label.toLocaleLowerCase("fr").includes(groupQuery));
  const pagination = usePagination(visible, 9, `${search}|${origine.join(",")}|${grouped}`);

  const refresh = (): void => {
    router.refresh();
  };

  const onSaved = (): void => {
    setEditing(null);
    setCreating(false);
    refresh();
  };

  const remove = async (appUser: AppUserDto): Promise<void> => {
    setError(null);
    if (!(await confirmDialog(`Supprimer ${appUser.nom} ${appUser.prenom} ?`))) return;
    try {
      const response = await fetch(`/api/app-users/${appUser.id}`, { method: "DELETE" });
      if (!response.ok) {
        const json = (await response.json()) as { error?: string };
        setError(json.error ?? "Suppression impossible");
        return;
      }
      refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    }
  };

  return (
    <div className="app-users-admin">
      {error !== null ? <p className="alert error">{error}</p> : null}

      {filterAppUserId != null ? (
        <p className="alert" style={{ marginBottom: "1.5rem" }}>
          {focused === null ? (
            "Utilisateur introuvable."
          ) : (
            <>
              Filtré sur <strong>{`${focused.nom} ${focused.prenom}`.trim()}</strong>.{" "}
            </>
          )}
          <a className="link" href="/utilisateurs">
            Voir tous les utilisateurs
          </a>
        </p>
      ) : null}

      {links.length > 0 ? (
        <label className="field" style={{ maxWidth: "28rem", marginBottom: "1rem" }}>
          Application
          <UiSelect
            value={selectedLinkId}
            aria-label="Application"
            onChange={(event) =>
              router.push(`/utilisateurs?lien=${encodeURIComponent(event.target.value)}`)
            }
          >
            {links.map((link) => (
              <option key={link.id} value={link.id}>
                {link.label}
              </option>
            ))}
          </UiSelect>
        </label>
      ) : null}

      <div className="list-filters">
        <SearchInput
          value={grouped ? groupSearch : search}
          onChange={grouped ? setGroupSearch : setSearch}
          placeholder={grouped ? "Rechercher un assistant IA…" : "Rechercher un nom, un email…"}
          label={grouped ? "Rechercher un assistant IA" : "Rechercher un utilisateur"}
        />
        <FilterMenu
          sections={
            [
              {
                id: "origine",
                label: "Origine",
                options: [
                  { value: "manuel", label: "Manuels" },
                  ...[...new Set([...linkLabels, ...origine.map((value) => value.slice(5))])].map(
                    (label) => ({
                      value: `lien:${label}`,
                      label: label === "" ? "Chatbot sans nom" : label,
                    }),
                  ),
                ],
                value: origine,
              },
            ] satisfies FilterMenuSection[]
          }
          onApply={(values) => {
            const params = new URLSearchParams();
            if (!grouped) params.set("grouper", "0");
            for (const value of values.origine ?? []) params.append("origine", value);
            const query = params.toString();
            router.push(query === "" ? "/utilisateurs" : `/utilisateurs?${query}`);
          }}
        />
      </div>

      {canWrite ? (
        <div className="tools" style={{ marginBottom: "1.5rem" }}>
          <button type="button" className="btn small" onClick={() => setCreating(true)}>
            Nouvel utilisateur
          </button>
        </div>
      ) : null}

      {filterAppUserId == null ? (
        <label className="inbox-group-toggle app-users-group-toggle">
          <input
            type="checkbox"
            checked={grouped}
            onChange={(event) => {
              const params = new URLSearchParams(searchParams.toString());
              setGroupSearch("");
              if (event.target.checked) params.delete("grouper");
              else params.set("grouper", "0");
              const suffix = params.toString();
              router.replace(`/utilisateurs${suffix === "" ? "" : `?${suffix}`}`, {
                scroll: false,
              });
            }}
          />
          <span className="inbox-group-toggle-track" aria-hidden="true" />
          <span>Grouper par assistant IA</span>
        </label>
      ) : null}

      {grouped ? (
        <div className="inbox-chatbot-cards conversations-overview-cards app-users-chatbot-cards">
          {visibleGroups.length === 0 ? (
            <div className="empty-state">
              <strong>
                {groups.length === 0 ? "Aucun utilisateur." : "Aucun assistant IA trouvé."}
              </strong>
              <span>
                {groups.length === 0
                  ? "Les utilisateurs issus d’un assistant IA ou ajoutés manuellement apparaîtront ici."
                  : "Modifiez votre recherche."}
              </span>
            </div>
          ) : (
            visibleGroups.map((group) => (
              <article className="inbox-chatbot-card" key={group.id}>
                <div className="inbox-chatbot-card-head">
                  <strong title={group.label}>{group.label}</strong>
                  <span className="badge">{group.total} utilisateur(s)</span>
                </div>
                <div className="inbox-chatbot-stats">
                  <span>
                    <b>{group.withEmail}</b>
                    <small>avec email</small>
                  </span>
                  <span>
                    <b>{group.withoutEmail}</b>
                    <small>sans email</small>
                  </span>
                  <span>
                    <b>{group.total}</b>
                    <small>total</small>
                  </span>
                </div>
                <div className="inbox-chatbot-card-foot">
                  <span className="hint">
                    {group.lastCreatedAt === null
                      ? "Aucun utilisateur"
                      : `Dernier ajout le ${new Date(group.lastCreatedAt).toLocaleDateString("fr-FR")}`}
                  </span>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => {
                      const params = new URLSearchParams(searchParams.toString());
                      params.delete("appUser");
                      params.delete("utilisateur");
                      params.delete("prospect");
                      params.set("grouper", "0");
                      params.set(
                        "origine",
                        group.manual
                          ? "manuel"
                          : `lien:${group.label === "Chatbot sans nom" ? "" : group.label}`,
                      );
                      router.push(`/utilisateurs?${params.toString()}`, { scroll: false });
                    }}
                  >
                    Ouvrir
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Nature</th>
                  <th>Origine</th>
                  <th>Email</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {pagination.pageItems.map((appUser) => (
                  <tr key={appUser.id}>
                    <td data-label="Nom">
                      {appUser.nom} {appUser.prenom}
                    </td>
                    <td data-label="Nature">
                      <span className="badge">{appUser.nature}</span>
                    </td>
                    <td data-label="Origine">
                      {appUser.origine === "libre" ? (
                        <>
                          <span className="badge orange">Libre</span>
                          <div className="muted-text">
                            {appUser.lienLabel === null || appUser.lienLabel === ""
                              ? "via un lien sans nom"
                              : `via « ${appUser.lienLabel} »`}
                          </div>
                        </>
                      ) : (
                        <span className="badge muted">Saisie</span>
                      )}
                    </td>
                    <td data-label="Email">
                      {appUser.email === "" ? (
                        <span className="badge warn">Email non fourni</span>
                      ) : (
                        appUser.email
                      )}
                    </td>
                    <td data-label="Actions" className="cell-actions">
                      <div className="tools">
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setFiche360Id(appUser.id)}
                        >
                          Fiche 360
                        </button>
                        {canWrite ? (
                          <>
                            <button
                              type="button"
                              className="btn ghost small"
                              onClick={() => setRegistrationsUser(appUser)}
                            >
                              Inscriptions
                            </button>
                            <button
                              type="button"
                              className="btn ghost small"
                              onClick={() => setEditing(appUser)}
                            >
                              Modifier
                            </button>
                            <button
                              type="button"
                              className="btn danger ghost small"
                              onClick={() => void remove(appUser)}
                            >
                              Supprimer
                            </button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      {initialAppUsers.length === 0 ? "Aucun utilisateur." : "Aucun résultat."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <Pagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            onPageChange={pagination.setPage}
            label="Pagination des utilisateurs"
          />
        </>
      )}

      {creating || editing !== null ? (
        <Modal
          title={editing === null ? "Nouvel utilisateur" : `Modifier ${editing.nom}`}
          onClose={() => {
            setEditing(null);
            setCreating(false);
          }}
        >
          <AppUserForm
            linkId={selectedLinkId}
            editing={editing}
            onSaved={onSaved}
            onCancel={() => {
              setEditing(null);
              setCreating(false);
            }}
          />
        </Modal>
      ) : null}

      {fiche360Id !== null ? (
        <AppUser360Modal appUserId={fiche360Id} onClose={() => setFiche360Id(null)} />
      ) : null}

      {registrationsUser !== null ? (
        <AppUserRegistrationsModal
          appUser={registrationsUser}
          onClose={() => setRegistrationsUser(null)}
        />
      ) : null}
    </div>
  );
}
