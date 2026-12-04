import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Ancien écran : remplacé par la vue unifiée /donnees. */
export default function LegacyDataPage(): never {
  redirect("/donnees");
}
