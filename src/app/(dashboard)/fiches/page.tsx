import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Ancienne URL : redirection vers Leads en conservant les filtres. */
export default async function FichesPage() {
  redirect("/donnees");
}
