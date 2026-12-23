import type { PoolClient } from "pg";
import { ficheAccessFor } from "@/application/fiche-access-context";

export function ficheAccessSettings(organizationId: string): [string, string, string] {
  const context = ficheAccessFor(organizationId);
  return context?.kind === "registered"
    ? ["registered", context.appUserId, context.linkId]
    : [context?.kind ?? "", "", ""];
}

export const FICHE_ACCESS_SETTINGS_SQL =
  "SELECT set_config('app.fiche_access', $1, true), set_config('app.fiche_app_user_id', $2, true), set_config('app.fiche_link_id', $3, true)";

export async function setFicheAccess(client: Pick<PoolClient, "query">, organizationId: string) {
  // No context is the default-deny path; prior transaction-local settings reset.
  if (!ficheAccessFor(organizationId)) return;
  await client.query(FICHE_ACCESS_SETTINGS_SQL, ficheAccessSettings(organizationId));
}
