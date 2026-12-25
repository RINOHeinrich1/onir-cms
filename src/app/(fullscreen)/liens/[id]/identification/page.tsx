import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { resolveEmailTransport } from "@/application/use-cases/email/email-settings-service";
import { linkListItems } from "@/application/use-cases/links/link-urls";
import { listChatLinks } from "@/application/use-cases/links/manage-chat-links";
import { LinkIdentificationSettings } from "@/components/links/LinkIdentificationSettings";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgEmailSettingsRepository } from "@/infrastructure/db/email-settings-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Méthode d’identification" };

export default async function LinkIdentificationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "links:update")) redirect("/liens");
  const { id } = await params;
  const pool = getPool();
  const links = await listChatLinks({ links: pgChatLinkRepository(pool) }, context.actor);
  const link = links.find((entry) => entry.id === id);
  if (link === undefined) notFound();
  const [row] = await linkListItems(pgChatLinkRepository(pool), [link]);
  if (row === undefined) notFound();
  const transport = await resolveEmailTransport(
    pgEmailSettingsRepository(pool),
    link.organizationId,
  ).catch(() => null);
  const smtpStatus =
    transport === null
      ? "unavailable"
      : transport.settings.lastTestOk === false
        ? "last-failed"
        : "configured";
  return (
    <main className="chatbot-config-page">
      <LinkIdentificationSettings
        link={{ ...row, createdByLabel: null }}
        canWrite={actorCan(context.actor, "links:update")}
        smtpStatus={smtpStatus}
      />
    </main>
  );
}
