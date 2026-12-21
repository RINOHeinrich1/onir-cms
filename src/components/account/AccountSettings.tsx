"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MemberDto } from "@/application/use-cases/organizations/manage-members";
import { ApiKeysPanel } from "@/components/api-keys/ApiKeysPanel";
import {
  type InvitationDto,
  InvitationsManager,
} from "@/components/invitations/InvitationsManager";
import { LimitProfilesManager } from "@/components/limit-profiles/LimitProfilesManager";
import { AddMemberForm, MembersTable } from "@/components/organizations/MembersTable";
import { OrganizationsAdminTable } from "@/components/organizations/OrganizationsAdminTable";
import { Modal } from "@/components/ui/Modal";
import { type DirectoryUser, UsersDirectory } from "@/components/users/UsersDirectory";
import type { ApiKey } from "@/domain/entities/api-key";
import type { Organization } from "@/domain/entities/organization";
import { ROLE_LABELS, type Role } from "@/domain/entities/user";

type AccountTab = "compte" | "organisation" | "utilisateurs" | "acces-api" | "profils";
type PeopleTab = "membres" | "invitations";
type OrganizationWithMembers = Organization & { members: MemberDto[] };

export function AccountSettings({
  email,
  role,
  organizationName,
  activeOrganizationId,
  isSuperAdmin,
  initialTab,
  initialPeopleTab,
  initialUsersTab,
  initialOrganizationId,
  organizations,
  invitations,
  apiKeys,
  canOrganizations,
  canUsers,
  canInvitations,
  canApiKeys,
}: {
  email: string;
  role: Role | null;
  organizationName: string | null;
  activeOrganizationId: string | null;
  isSuperAdmin: boolean;
  initialTab: AccountTab;
  initialPeopleTab: PeopleTab;
  initialUsersTab: "comptes" | "invitations";
  initialOrganizationId: string | null;
  organizations: OrganizationWithMembers[];
  invitations: InvitationDto[];
  apiKeys: ApiKey[];
  canOrganizations: boolean;
  canUsers: boolean;
  canInvitations: boolean;
  canApiKeys: boolean;
}) {
  const router = useRouter();
  const tabs: { id: AccountTab; label: string }[] = [
    { id: "compte", label: "Mon compte" },
    ...(canOrganizations ? [{ id: "organisation" as const, label: "Organisation" }] : []),
    ...(canUsers || canInvitations ? [{ id: "utilisateurs" as const, label: "Utilisateurs" }] : []),
    ...(canApiKeys ? [{ id: "acces-api" as const, label: "Accès API" }] : []),
    ...(isSuperAdmin ? [{ id: "profils" as const, label: "Profils de limites" }] : []),
  ];
  const allowedTabs = new Set(tabs.map((entry) => entry.id));
  const [tab, setTab] = useState<AccountTab>(allowedTabs.has(initialTab) ? initialTab : "compte");
  const [peopleTab, setPeopleTab] = useState<PeopleTab>(initialPeopleTab);
  const [usersTab, setUsersTab] = useState<"comptes" | "invitations">(
    initialUsersTab === "invitations" && canInvitations
      ? "invitations"
      : canUsers
        ? "comptes"
        : "invitations",
  );
  const initialSelected =
    organizations.find((organization) => organization.id === initialOrganizationId)?.id ??
    organizations.find((organization) => organization.id === activeOrganizationId)?.id ??
    organizations[0]?.id ??
    null;
  const [selectedOrganizationId, setSelectedOrganizationId] = useState<string | null>(
    initialSelected,
  );
  const [orgModal, setOrgModal] = useState<{
    organizationId: string;
    mode: "membres" | "ajouter" | "invitations";
  } | null>(null);
  const modalOrganization =
    orgModal === null
      ? null
      : (organizations.find((organization) => organization.id === orgModal.organizationId) ?? null);
  const activeOrganization =
    organizations.find((organization) => organization.id === activeOrganizationId) ?? null;
  const directoryMap = new Map<string, DirectoryUser>();
  for (const org of organizations) {
    for (const member of org.members) {
      const existingUser = directoryMap.get(member.userId);
      if (existingUser === undefined) {
        directoryMap.set(member.userId, {
          userId: member.userId,
          email: member.email,
          isSuperAdmin: member.isSuperAdmin,
          actif: member.actif,
          mustChangePassword: member.mustChangePassword,
          memberships: [{ organizationId: org.id, organizationName: org.name, role: member.role }],
        });
      } else {
        existingUser.memberships.push({
          organizationId: org.id,
          organizationName: org.name,
          role: member.role,
        });
      }
    }
  }
  const directoryUsers = [...directoryMap.values()].sort((a, b) => a.email.localeCompare(b.email));

  return (
    <section>
      <div className="page-head">
        <div>
          <span className="eyebrow">Compte</span>
          <h1 className="text-title">Paramètres du compte</h1>
        </div>
      </div>

      <div className="page-tabs channel-tabs" role="tablist" aria-label="Paramètres du compte">
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            className="channel-tab"
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === "compte" ? (
        <section className="card">
          <h3>Mon compte</h3>
          <div className="grid-2">
            <p>
              <span className="hint">Email</span>
              <br />
              <strong>{email}</strong>
            </p>
            <p>
              <span className="hint">Rôle</span>
              <br />
              <span className="badge">
                {isSuperAdmin ? "super-admin" : role === null ? "—" : ROLE_LABELS[role]}
              </span>
            </p>
            <p>
              <span className="hint">Organisation active</span>
              <br />
              <strong>{organizationName ?? "Aucune organisation"}</strong>
            </p>
          </div>
          <div className="tools" style={{ marginTop: "1.5rem" }}>
            <Link className="btn small" href="/change-password">
              Changer le mot de passe
            </Link>
          </div>
        </section>
      ) : null}

      {tab === "organisation" && canOrganizations ? (
        <>
          <OrganizationsAdminTable
            key={organizations.map((organization) => organization.id).join("|")}
            initialOrganizations={organizations.map((organization) => ({
              ...organization,
              membersCount: organization.members.length,
            }))}
            isSuperAdmin={isSuperAdmin}
            activeOrganizationId={activeOrganizationId}
            onOpenMembers={(organizationId, mode) => {
              setSelectedOrganizationId(organizationId);
              setPeopleTab(mode === "invitations" ? "invitations" : "membres");
              setOrgModal({ organizationId, mode: mode ?? "membres" });
            }}
          />
        </>
      ) : null}

      {tab === "utilisateurs" && (canUsers || canInvitations) ? (
        <section>
          <div
            className="account-subtabs channel-tabs"
            role="tablist"
            aria-label="Utilisateurs et invitations"
          >
            {canUsers ? (
              <button
                type="button"
                role="tab"
                aria-selected={usersTab === "comptes"}
                className="channel-tab"
                onClick={() => setUsersTab("comptes")}
              >
                Utilisateurs
              </button>
            ) : null}
            {canInvitations ? (
              <button
                type="button"
                role="tab"
                aria-selected={usersTab === "invitations"}
                className="channel-tab"
                onClick={() => setUsersTab("invitations")}
              >
                Invitations
              </button>
            ) : null}
          </div>
          {usersTab === "comptes" && canUsers ? (
            <UsersDirectory
              initialUsers={directoryUsers}
              organizations={organizations.map((organization) => ({
                id: organization.id,
                name: organization.name,
              }))}
              activeOrganizationId={activeOrganizationId}
              initialOrganizationId={selectedOrganizationId}
              isSuperAdmin={isSuperAdmin}
              canCreate={canUsers}
            />
          ) : null}
          {usersTab === "invitations" && canInvitations ? (
            <InvitationsManager
              key={`utilisateurs:invitations:${isSuperAdmin ? "super" : (activeOrganizationId ?? "none")}`}
              initialInvitations={invitations}
              organizations={organizations.map((organization) => ({
                id: organization.id,
                name: organization.name,
              }))}
              isSuperAdmin={isSuperAdmin}
              activeOrganizationId={activeOrganizationId}
              defaultOrganizationId={isSuperAdmin ? null : activeOrganizationId}
            />
          ) : null}
        </section>
      ) : null}

      {tab === "acces-api" && canApiKeys ? (
        <section>
          <h3>Accès API</h3>
          <p className="hint">
            Clés de l’organisation active : <strong>{activeOrganization?.name ?? "—"}</strong>.
          </p>
          <ApiKeysPanel initialKeys={apiKeys} />
        </section>
      ) : null}

      {tab === "profils" && isSuperAdmin ? (
        <section>
          <p className="hint">
            Les profils sont la source de vérité des limites et des accès IA. Toute modification est
            appliquée aux organisations liées.
          </p>
          <LimitProfilesManager />
        </section>
      ) : null}

      {orgModal !== null && modalOrganization !== null ? (
        <Modal
          title={
            orgModal.mode === "invitations"
              ? `Invitations — ${modalOrganization.name}`
              : orgModal.mode === "ajouter"
                ? `Ajouter un membre — ${modalOrganization.name}`
                : `Membres — ${modalOrganization.name}`
          }
          onClose={() => setOrgModal(null)}
        >
          {orgModal.mode === "invitations" ? (
            canInvitations ? (
              <InvitationsManager
                key={`${modalOrganization.id}:invitations`}
                initialInvitations={invitations}
                organizations={organizations.map((organization) => ({
                  id: organization.id,
                  name: organization.name,
                }))}
                isSuperAdmin={isSuperAdmin}
                activeOrganizationId={modalOrganization.id}
              />
            ) : (
              <p className="hint">Action non autorisée.</p>
            )
          ) : orgModal.mode === "ajouter" ? (
            canUsers ? (
              <AddMemberForm
                key={`${modalOrganization.id}:ajouter`}
                organizationId={modalOrganization.id}
                onCancel={() => setOrgModal(null)}
                onDone={() => {
                  setOrgModal(null);
                  router.refresh();
                }}
              />
            ) : (
              <p className="hint">Action non autorisée.</p>
            )
          ) : canUsers ? (
            <MembersTable
              key={`${modalOrganization.id}:${modalOrganization.members.length}:membres`}
              organizationId={modalOrganization.id}
              initialMembers={modalOrganization.members}
              onAddMember={() =>
                setOrgModal({ organizationId: modalOrganization.id, mode: "ajouter" })
              }
            />
          ) : (
            <p className="hint">Action non autorisée.</p>
          )}
        </Modal>
      ) : null}
    </section>
  );
}

export type { AccountTab, PeopleTab };
