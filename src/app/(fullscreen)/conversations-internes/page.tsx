import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { NewBadge } from "@/components/ui/NewBadge";
import { UiSelect } from "@/components/ui/UiSelect";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const metadata: Metadata = { title: "Conversations internes" };
export const dynamic = "force-dynamic";

function formatDate(value: string | null): string {
  if (value === null) return "Aucun message";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default async function InternalConversationsAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ linkId?: string; userId?: string; statut?: string }>;
}) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!context.actor.isSuperAdmin && context.actor.role !== "admin") redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const pool = getPool();
  const organizationId = context.actor.organizationId;
  const [conversations, links] = await Promise.all([
    pgConversationRepository(pool).listInternalConversations(organizationId, null),
    pgChatLinkRepository(pool).list(organizationId),
  ]);
  const labels = new Map(links.map((link) => [link.id, link.label]));
  const filters = await searchParams;
  const internalLinks = links.filter((link) => {
    const channel = link.channels?.page;
    return channel?.enabled === true && channel.identificationMode === "internal";
  });
  const owners = new Map(
    conversations.map((conversation) => [
      conversation.internalUserId ?? "",
      conversation.visitorNom || conversation.visitorEmail || "Utilisateur",
    ]),
  );
  const visible = conversations.filter((conversation) => {
    if (
      filters.linkId !== undefined &&
      filters.linkId !== "" &&
      conversation.linkId !== filters.linkId
    ) {
      return false;
    }
    if (
      filters.userId !== undefined &&
      filters.userId !== "" &&
      conversation.internalUserId !== filters.userId
    ) {
      return false;
    }
    if (filters.statut === "en_cours" && conversation.statut !== "en_cours") return false;
    if (filters.statut === "finalisee" && conversation.statut !== "finalisee") return false;
    return true;
  });

  return (
    <div className="internal-catalog">
      <header className="internal-catalog-head">
        <div>
          <span className="eyebrow">
            Administration <NewBadge />
          </span>
          <h1>Toutes les conversations internes</h1>
          <p className="hint">Vue des échanges internes de l’organisation.</p>
        </div>
        <Link className="btn ghost small" href="/mes-conversations">
          Mes conversations
        </Link>
      </header>

      <form className="internal-filters" method="get">
        <label className="field">
          Assistant
          <UiSelect name="linkId" defaultValue={filters.linkId ?? ""}>
            <option value="">Tous les assistants</option>
            {internalLinks.map((link) => (
              <option key={link.id} value={link.id}>
                {link.label || "Assistant interne"}
              </option>
            ))}
          </UiSelect>
        </label>
        <label className="field">
          Utilisateur
          <UiSelect name="userId" defaultValue={filters.userId ?? ""}>
            <option value="">Tous les utilisateurs</option>
            {[...owners.entries()].map(([userId, label]) => (
              <option key={userId} value={userId}>
                {label}
              </option>
            ))}
          </UiSelect>
        </label>
        <label className="field">
          Statut
          <UiSelect name="statut" defaultValue={filters.statut ?? ""}>
            <option value="">Tous les statuts</option>
            <option value="en_cours">En cours</option>
            <option value="finalisee">Terminées</option>
          </UiSelect>
        </label>
        <button type="submit" className="btn small">
          Filtrer
        </button>
      </form>

      {visible.length === 0 ? (
        <section className="card">
          <h2>Aucune conversation interne</h2>
          <p className="hint">Aucune conversation ne correspond aux filtres.</p>
        </section>
      ) : (
        <ul className="internal-conversation-list">
          {visible.map((conversation) => (
            <li key={conversation.id}>
              <Link
                className="internal-conversation-card"
                href={`/assistants/${conversation.linkId}?conversation=${conversation.id}`}
              >
                <span>
                  <strong>{labels.get(conversation.linkId) ?? "Assistant interne"}</strong>
                  <span className="hint">
                    {conversation.visitorNom || conversation.visitorEmail} ·{" "}
                    {formatDate(conversation.lastMessageAt ?? conversation.createdAt)}
                  </span>
                </span>
                <span className={conversation.statut === "finalisee" ? "badge muted" : "badge"}>
                  {conversation.statut === "finalisee" ? "Terminée" : "En cours"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
