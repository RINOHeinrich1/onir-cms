import { redirect } from "next/navigation";

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Ancienne URL : redirige vers la liste des utilisateurs en conservant les filtres. */
export default async function ProspectsRedirectPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const nextKey = key === "prospect" ? "utilisateur" : key;
    if (Array.isArray(value)) {
      for (const entry of value) query.append(nextKey, entry);
    } else {
      query.set(nextKey, value);
    }
  }
  const suffix = query.toString();
  redirect(suffix === "" ? "/utilisateurs" : `/utilisateurs?${suffix}`);
}
