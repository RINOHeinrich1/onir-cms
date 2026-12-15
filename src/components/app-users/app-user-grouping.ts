import type { AppUser } from "@/domain/entities/app-user";

export type AppUserGroup = {
  id: string;
  label: string;
  manual: boolean;
  total: number;
  withEmail: number;
  withoutEmail: number;
  lastCreatedAt: string | null;
};

type GroupableAppUser = Pick<AppUser, "origine" | "lienLabel" | "email" | "createdAt">;

export const MANUAL_APP_USER_GROUP_ID = "ajout-manuel";

function emptyGroup(id: string, label: string, manual: boolean): AppUserGroup {
  return {
    id,
    label,
    manual,
    total: 0,
    withEmail: 0,
    withoutEmail: 0,
    lastCreatedAt: null,
  };
}

function addAppUserToGroup(group: AppUserGroup, appUser: GroupableAppUser): void {
  group.total += 1;
  if (appUser.email.trim() === "") group.withoutEmail += 1;
  else group.withEmail += 1;
  if (group.lastCreatedAt === null || appUser.createdAt > group.lastCreatedAt) {
    group.lastCreatedAt = appUser.createdAt;
  }
}

/** Regroupe les utilisateurs par origine : ajout manuel ou assistant IA. */
export function groupAppUsers(appUsers: readonly GroupableAppUser[]): AppUserGroup[] {
  const groups = new Map<string, AppUserGroup>();
  for (const appUser of appUsers) {
    const manual = appUser.origine === "saisie";
    const label = manual
      ? "Ajout manuel"
      : appUser.lienLabel === null || appUser.lienLabel.trim() === ""
        ? "Chatbot sans nom"
        : appUser.lienLabel;
    const id = manual ? MANUAL_APP_USER_GROUP_ID : `chatbot:${label}`;
    const group = groups.get(id) ?? emptyGroup(id, label, manual);
    addAppUserToGroup(group, appUser);
    groups.set(id, group);
  }

  return [...groups.values()].sort((left, right) => {
    if (left.manual !== right.manual) return left.manual ? -1 : 1;
    if (right.total !== left.total) return right.total - left.total;
    return left.label.localeCompare(right.label, "fr");
  });
}
