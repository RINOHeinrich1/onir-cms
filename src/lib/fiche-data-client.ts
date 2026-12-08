export type FicheApiItem = {
  id: string;
  ficheCollecteId: string;
  data: Record<string, unknown>;
  chatLinkIds?: string[];
  archivee?: boolean;
};

async function jsonError(response: Response, fallback: string): Promise<string> {
  const json = (await response.json().catch(() => ({}))) as { error?: string };
  return json.error ?? fallback;
}

export async function ficheModelId(key: string): Promise<string> {
  const response = await fetch("/api/fiches-collecte", { cache: "no-store" });
  const json = (await response.json().catch(() => ({}))) as {
    fiches?: Array<{ id: string; key: string }>;
    error?: string;
  };
  if (!response.ok) throw new Error(json.error ?? "Modèles de fiches indisponibles");
  const model = json.fiches?.find((entry) => entry.key === key);
  if (model === undefined) throw new Error(`Modèle ${key} introuvable`);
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
