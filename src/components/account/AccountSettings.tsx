"use client";

import Link from "next/link";
import { useState } from "react";
import type { MemberDto } from "@/application/use-cases/organizations/manage-members";
import { ApiKeysPanel } from "@/components/api-keys/ApiKeysPanel";
import { ExpirationAlertSettings } from "@/components/configuration/ExpirationAlertSettings";
import {
  type InvitationDto,
  InvitationsManager,
} from "@/components/invitations/InvitationsManager";
import { LimitProfilesManager } from "@/components/limit-profiles/LimitProfilesManager";
import { MembersTable } from "@/components/organizations/MembersTable";
import { OrganizationsAdminTable } from "@/components/organizations/OrganizationsAdminTable";
import { CharterSelect } from "@/components/ui/CharterSelect";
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
  initialOrganizationId,
  organizations,
  invitations,
  apiKeys,
  canOrganizations,
  canUsers,
  canInvitations,
  canApiKeys,
  expirationAlertDays,
}: {
  email: string;
  role: Role | null;
  organizationName: string | null;
  activeOrganizationId: string | null;
  isSuperAdmin: boolean;
  initialTab: AccountTab;
  initialPeopleTab: PeopleTab;
  initialOrganizationId: string | null;
  organizations: OrganizationWithMembers[];
  invitations: InvitationDto[];
  apiKeys: ApiKey[];
  canOrganizations: boolean;
  canUsers: boolean;
  canInvitations: boolean;
  canApiKeys: boolean;
  expirationAlertDays: number | null;
}) {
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
  const initialSelected =
    organizations.find((organization) => organization.id === initialOrganizationId)?.id ??
    organizations.find((organization) => organization.id === activeOrganizationId)?.id ??
    organizations[0]?.id ??
    null;
  const [selectedOrganizationId, setSelectedOrganizationId] = useState<string | null>(
    initialSelected,
  );
  const selectedOrganization =
    organizations.find((organization) => organization.id === selectedOrganizationId) ?? null;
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
          {expirationAlertDays !== null ? (
            <ExpirationAlertSettings
              initialDays={expirationAlertDays}
              organizationName={organizationName ?? "l’organisation active"}
            />
          ) : null}
          <OrganizationsAdminTable
            key={organizations.map((organization) => organization.id).join("|")}
            initialOrganizations={organizations.map((organization) => ({
              ...organization,
              membersCount: organization.members.length,
            }))}
            isSuperAdmin={isSuperAdmin}
            activeOrganizationId={activeOrganizationId}
            onOpenMembers={(organizationId) => {
              setSelectedOrganizationId(organizationId);
              setPeopleTab("membres");
            }}
          />
          {canUsers || canInvitations ? (
            <section style={{ marginTop: "2rem" }}>
              {organizations.length > 0 ? (
                <div className="field" style={{ maxWidth: "28rem" }}>
                  <span>Organisation</span>
                  <CharterSelect
                    value={selectedOrganizationId ?? ""}
                    options={organizations.map((organization) => ({
                      value: organization.id,
                      label: organization.name,
                    }))}
                    onChange={(value) => setSelectedOrganizationId(value || null)}
                    ariaLabel="Organisation"
                    disabled={!isSuperAdmin}
                  />
                </div>
              ) : (
                <p className="hint">Aucune organisation accessible.</p>
              )}
              <div
                className="account-subtabs channel-tabs"
                role="tablist"
                aria-label="Membres et invitations"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={peopleTab === "membres"}
                  className="channel-tab"
                  onClick={() => setPeopleTab("membres")}
                >
                  Membres
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={peopleTab === "invitations"}
                  className="channel-tab"
                  onClick={() => setPeopleTab("invitations")}
                >
                  Invitations
                </button>
              </div>
              {peopleTab === "membres" ? (
                selectedOrganization === null ? (
                  <p className="hint">Sélectionnez une organisation.</p>
                ) : (
                  <>
                    <h3>Membres — {selectedOrganization.name}</h3>
                    <MembersTable
                      key={`${selectedOrganization.id}:${selectedOrganization.members.length}`}
                      organizationId={selectedOrganization.id}
                      initialMembers={selectedOrganization.members}
                    />
                  </>
                )
              ) : (
                <InvitationsManager
                  key={selectedOrganizationId ?? "active"}
                  initialInvitations={invitations}
                  organizations={organizations.map((organization) => ({
                    id: organization.id,
                    name: organization.name,
                  }))}
                  isSuperAdmin={isSuperAdmin}
                  activeOrganizationId={selectedOrganizationId ?? activeOrganizationId}
                />
              )}
            </section>
          ) : null}
        </>
      ) : null}

      {tab === "utilisateurs" && canUsers ? (
        <UsersDirectory
          initialUsers={directoryUsers}
          organizations={organizations.map((organization) => ({
            id: organization.id,
            name: organization.name,
          }))}
          activeOrganizationId={activeOrganizationId}
          isSuperAdmin={isSuperAdmin}
          canCreate={canUsers}
        />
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
    </section>
  );
}

export type { AccountTab, PeopleTab };
