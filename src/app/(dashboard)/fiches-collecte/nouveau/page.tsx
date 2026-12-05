import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function LegacyNewFicheCollectePage(): never {
  redirect("/donnees/modeles/nouveau");
}
