import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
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
          <span className="eyebrow">Espace interne</span>
          <h1>Mes assistants</h1>
          <p className="hint">Les assistants auxquels vous avez accès dans cette organisation.</p>
        </div>
        <Link className="btn ghost small" href="/mes-conversations">
          Mes conversations
        </Link>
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
        <div className="internal-catalog-grid">
          {internalLinks.map((link) => (
            <Link className="internal-assistant-card" href={`/assistants/${link.id}`} key={link.id}>
              <span className="internal-assistant-icon" aria-hidden="true">
                IA
              </span>
              <strong>{link.label || "Assistant interne"}</strong>
              <span className="hint">Accès réservé aux utilisateurs autorisés.</span>
              <span className="internal-assistant-open">Ouvrir l’assistant →</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
