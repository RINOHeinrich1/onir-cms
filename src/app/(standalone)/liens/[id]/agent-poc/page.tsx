import { notFound, redirect } from "next/navigation";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function LegacyAgentPage({ params, searchParams }: PageProps) {
  if (process.env.AGENT_BETA_ENABLED !== "1") notFound();
  const { id } = await params;
  const query = await searchParams;
  const surface = query.surface === "widget" ? "widget" : "page";
  const session =
    typeof query.session === "string" ? `&session=${encodeURIComponent(query.session)}` : "";
  redirect(`/liens/${id}/agent-beta?surface=${surface}${session}`);
}
