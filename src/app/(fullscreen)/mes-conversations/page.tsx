import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { NewBadge } from "@/components/ui/NewBadge";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const metadata: Metadata = { title: "Mes conversations" };
export const dynamic = "force-dynamic";

function formatDate(value: string | null): string {
  if (value === null) return "Aucun message";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default async function MyInternalConversationsPage() {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "chat:use")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const pool = getPool();
  const organizationId = context.actor.organizationId;
  const [conversations, links] = await Promise.all([
    pgConversationRepository(pool).listInternalConversations(organizationId, context.actor.id),
    pgChatLinkRepository(pool).list(organizationId),
  ]);
  const labels = new Map(links.map((link) => [link.id, link.label]));
  const isAdmin = context.actor.isSuperAdmin || context.actor.role === "admin";

  return (
    <div className="internal-catalog">
      <header className="internal-catalog-head">
        <div>
          <span className="eyebrow">
            Espace interne <NewBadge />
          </span>
          <h1>Mes conversations</h1>
          <p className="hint">Reprenez une discussion avec vos assistants internes.</p>
        </div>
        <div className="internal-catalog-actions">
          <Link className="btn ghost small" href="/mes-assistants">
            Mes assistants
          </Link>
          {isAdmin ? (
            <Link className="btn small" href="/conversations-internes">
              Toutes les conversations internes
            </Link>
          ) : null}
        </div>
      </header>

      {conversations.length === 0 ? (
        <section className="card">
          <h2>Aucune conversation</h2>
          <p className="hint">Ouvrez un assistant pour démarrer votre première discussion.</p>
          <Link className="btn small" href="/mes-assistants">
            Voir mes assistants
          </Link>
        </section>
      ) : (
        <ul className="internal-conversation-list">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <Link
                className="internal-conversation-card"
                href={`/assistants/${conversation.linkId}?conversation=${conversation.id}`}
              >
                <span>
                  <strong>{labels.get(conversation.linkId) ?? "Assistant interne"}</strong>
                  <span className="hint">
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
