import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { ChatbotTemplatePreview } from "@/components/links/ChatbotTemplatePreview";
import { chatbotTemplatePreviewUrl } from "@/components/links/chatbot-preview-url";
import { NewBadge } from "@/components/ui/NewBadge";
import { channelsForLink } from "@/domain/entities/chat";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgInternalChatAccessRepository } from "@/infrastructure/db/internal-chat-access-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const metadata: Metadata = { title: "Mes assistants" };
export const dynamic = "force-dynamic";

export default async function MyAssistantsPage() {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "chat:use")) redirect("/dashboard");
  if (context.actor.organizationId === null) redirect("/dashboard");

  const pool = getPool();
  const organizationId = context.actor.organizationId;
  const links = await pgChatLinkRepository(pool).list(organizationId);
  const access = pgInternalChatAccessRepository(pool);
  const isAdmin = context.actor.isSuperAdmin || context.actor.role === "admin";
  const internalLinks = [];
  for (const link of links) {
    const channel = channelsForLink(link).page;
    if (!link.actif || !channel.enabled || channel.identificationMode !== "internal") continue;
    if (!isAdmin && !(await access.isGranted(organizationId, link.id, context.actor.id))) continue;
    internalLinks.push(link);
  }

  return (
    <div className="internal-catalog">
      <header className="internal-catalog-head">
        <div>
          <span className="eyebrow">
            Espace interne <NewBadge />
          </span>
          <h1>Mes assistants</h1>
          <p className="hint">Les assistants auxquels vous avez accès dans cette organisation.</p>
        </div>
      </header>

      {internalLinks.length === 0 ? (
        <section className="card">
          <h2>Aucun assistant disponible</h2>
          <p className="hint">
            Aucun assistant interne ne vous a encore été attribué. Contactez un administrateur de
            votre organisation.
          </p>
        </section>
      ) : (
        <div className="links-admin">
          <div className="chatbot-grid chatbot-grid--links">
            {internalLinks.map((link) => (
              <Link
                className="chatbot-card chatbot-card--links internal-assistant-link"
                href={`/assistants/${link.id}`}
                key={link.id}
              >
                <div className="chatbot-card-media">
                  <ChatbotTemplatePreview
                    url={chatbotTemplatePreviewUrl(link)}
                    name={link.label || "Assistant interne"}
                  />
                  <span className="chatbot-status-pill is-muted">
                    <span className="chatbot-status-dot" aria-hidden="true" />
                    Interne
                  </span>
                </div>
                <div className="chatbot-card-body">
                  <h2 title={link.label || "Assistant interne"}>
                    {link.label || "Assistant interne"}
                  </h2>
                  <p className="chatbot-card-subtitle">
                    Assistant interne sécurisé, réservé aux utilisateurs autorisés.
                  </p>
                  <div className="chatbot-card-footer">
                    <span className="chatbot-card-visits">Accès organisation</span>
                    <span className="btn small chatbot-card-manage">
                      Ouvrir <span aria-hidden="true">→</span>
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
