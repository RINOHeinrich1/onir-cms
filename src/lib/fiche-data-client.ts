export type FicheApiItem = {
  id: string;
  ficheCollecteId: string;
  data: Record<string, unknown>;
  chatLinkIds?: string[];
  archivee?: boolean;
};

const modelIds = new Map<string, string>();

async function jsonError(response: Response, fallback: string): Promise<string> {
  const json = (await response.json().catch(() => ({}))) as { error?: string };
  return json.error ?? fallback;
}

export async function ficheModelId(key: string): Promise<string> {
  const cached = modelIds.get(key);
  if (cached !== undefined) return cached;
  const response = await fetch("/api/fiches-collecte", { cache: "no-store" });
  const json = (await response.json().catch(() => ({}))) as {
    fiches?: Array<{ id: string; key: string }>;
    error?: string;
  };
  if (!response.ok) throw new Error(json.error ?? "Modèles de fiches indisponibles");
  const model = json.fiches?.find((entry) => entry.key === key);
  if (model === undefined) throw new Error(`Modèle ${key} introuvable`);
  modelIds.set(key, model.id);
  return model.id;
}

export async function listFichesForModel(key: string): Promise<FicheApiItem[]> {
  const modelId = await ficheModelId(key);
  const response = await fetch("/api/fiches?filtre=toutes", { cache: "no-store" });
  const json = (await response.json().catch(() => ({}))) as {
    fiches?: FicheApiItem[];
    error?: string;
  };
  if (!response.ok) throw new Error(json.error ?? "Fiches indisponibles");
  return (json.fiches ?? []).filter((fiche) => fiche.ficheCollecteId === modelId);
}

export async function createFicheData(
  key: string,
  data: Record<string, unknown>,
  chatLinkIds: string[] = [],
  options: { draftTemporary?: boolean } = {},
): Promise<FicheApiItem> {
  const modelId = await ficheModelId(key);
  const response = await fetch("/api/fiches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ficheCollecteId: modelId,
      data,
      scopeMode: options.draftTemporary
        ? "none"
        : chatLinkIds.length === 0
          ? "global"
          : "restricted",
      ...(options.draftTemporary ? { draftTemporary: true } : {}),
      chatLinkIds,
    }),
  });
  const json = (await response.json().catch(() => ({}))) as {
    fiche?: FicheApiItem;
    error?: string;
  };
  if (!response.ok || json.fiche === undefined)
    throw new Error(json.error ?? "Création impossible");
  return json.fiche;
}

export async function updateFicheData(id: string, patch: Record<string, unknown>): Promise<void> {
  const response = await fetch(`/api/fiches/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await jsonError(response, "Mise à jour impossible"));
}

export async function archiveFiche(id: string): Promise<void> {
  await updateFicheData(id, { archivee: true });
}

export async function uploadDraftFichePhoto(input: {
  fichier: File;
  libelle: string;
  description: string;
}): Promise<string> {
  const form = new FormData();
  form.set("fichier", input.fichier);
  const uploaded = await fetch("/api/fiches/photo", { method: "POST", body: form });
  const uploadJson = (await uploaded.json().catch(() => ({}))) as { key?: string; error?: string };
  if (!uploaded.ok || typeof uploadJson.key !== "string")
    throw new Error(uploadJson.error ?? "Import de la photo impossible.");
  const fiche = await createFicheData(
    "photos",
    {
      libelle: input.libelle,
      description: input.description,
      fichier: uploadJson.key,
    },
    [],
    { draftTemporary: true },
  );
  return fiche.id;
}
