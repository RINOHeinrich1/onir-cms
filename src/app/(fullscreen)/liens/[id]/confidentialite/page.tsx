import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listConfidentialites } from "@/application/use-cases/confidentialites/manage-confidentialites";
import { linkListItems } from "@/application/use-cases/links/link-urls";
import { listChatLinks } from "@/application/use-cases/links/manage-chat-links";
import { LinkConfidentialitySettings } from "@/components/links/LinkConfidentialitySettings";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Confidentialité" };

export default async function LinkConfidentialityPage({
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
  const policies = await listConfidentialites(
    { confidentialites: pgConfidentialiteRepository(pool) },
    context.actor,
  );
  return (
    <main className="chatbot-config-page">
      <LinkConfidentialitySettings
        link={{ ...row, createdByLabel: null }}
        policies={policies.map((policy) => ({
          id: policy.id,
          titre: policy.titre,
          texte: policy.texte,
          lien: policy.lien,
          actif: policy.actif,
        }))}
        canWrite={actorCan(context.actor, "links:update")}
      />
    </main>
  );
}
