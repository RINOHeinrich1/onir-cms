import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { ChatbotCreatePage } from "@/components/links/ChatbotCreatePage";
import { parseProjectOrientation } from "@/components/links/project-orientation";
import { getSessionContext } from "@/infrastructure/session/current-user";
import { loadChatbotFormOptions } from "../chatbot-form-options";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Nouveau projet" };

export default async function NewChatbotPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");
  if (!actorCan(context.actor, "links:create")) redirect("/liens");
  const options = await loadChatbotFormOptions(context.actor);
  const orientation = parseProjectOrientation((await searchParams).orientation);
  return <ChatbotCreatePage options={options} initialOrientation={orientation} />;
}
