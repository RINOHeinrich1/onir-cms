import { isValidParamValue, type TemplateParamSchema } from "@/domain/template-params";

export type GuidedRendering =
  | { mode: "native" }
  | { mode: "template"; publisherId: string; key: string; version: string };
export type GuidedPresentation = {
  rendering: GuidedRendering;
  name: string;
  digest: string | null;
  fields: { key: string; label: string; limit: number; multiline: boolean }[];
  values: Record<string, string>;
};
export type GuidedDraft = {
  turns: { question: string; answer: string }[];
  presentation?: GuidedPresentation;
};

export const GUIDED_MESSAGE = "@project";
export const GUIDED_INSTRUCTIONS = `
Conduis un dialogue en français ou en malagasy, dans la langue du client. Ne pose qu'une question indispensable à la fois, en langage courant. Si le besoin est suffisant, openQuestions=[] et aucune question de confort. Ne répète pas une information acquise. Ne déduis pas de droits.
Assistant : clarifie la mission, le public, les sources si information, la destination si collecte.
Site : clarifie les actions des visiteurs. Distingue présentation statique, catalogue actualisable et demandes. Le choix visuel se fait ensuite dans le catalogue.
Suivi : clarifie l'indicateur, les données, l'accès et la restitution. Demande une règle de calcul seulement si ambiguë.
Backoffice central ONIR-CMS : l'administration centrale des fiches et modèles par l'équipe autorisée ne nécessite ni compte visiteur public ni modèle owner. Un catalogue administré par l'entreprise reste shared et peut être affiché publiquement. Ne propose owner que sur demande explicite de fiches propres à chaque utilisateur, avec page registered, registration policy et profil shared cohérents ; n'impose jamais owner + registered + profil par défaut pour un site public.
Collecte : une seule intention fonctionnelle de collecte (canonique data_collection ; lead_capture est un alias legacy lisible). Choisis une seule fois le canal (formulaire natif modelForm ou conversation messages) et les champs ; ne demande jamais deux fois la collecte.
criteria.identificationMode est déduit de set_identification_mode : ne produis jamais de valeur contradictoire.
Pour les options exigeant une réponse libre, omets options. Pour les boutons, fournis uniquement des décisions structurées applicables. Ne reporte jamais silencieusement un besoin explicite.`;

function record(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}
export function readRendering(x: unknown): GuidedRendering | null {
  if (!record(x)) return null;
  if (x.mode === "native" && Object.keys(x).length === 1) return { mode: "native" };
  const { mode, publisherId, key, version } = x;
  if (
    mode !== "template" ||
    Object.keys(x).length !== 4 ||
    typeof publisherId !== "string" ||
    typeof key !== "string" ||
    typeof version !== "string"
  )
    return null;
  return { mode, publisherId, key, version };
}
export function matchesTemplate(
  r: GuidedRendering,
  identity: { publisherId: string; key: string; version: string },
) {
  return (
    r.mode === "template" &&
    r.publisherId === identity.publisherId &&
    r.key === identity.key &&
    r.version === identity.version
  );
}
// The browser supplies overrides only. Field definitions and defaults come from the pinned manifest.
export function presentationDraft(
  rendering: GuidedRendering,
  name: string,
  digest: string | null,
  params: readonly TemplateParamSchema[],
  raw: unknown,
): GuidedPresentation | null {
  if (!record(raw) || Object.keys(raw).length > 64 || JSON.stringify(raw).length > 16000)
    return null;
  const editable = params.filter((p) => p.type === "string" || p.type === "text");
  const fields = editable.map((p) => ({
    key: p.key,
    label: p.label,
    limit: p.maxLength ?? 200,
    multiline: p.type === "text",
  }));
  const values: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(raw)) {
    const param = editable.find((p) => p.key === key);
    if (!param || typeof value !== "string" || !isValidParamValue(param, value)) return null;
    values[key] = value;
  }
  return { rendering, name, digest, fields, values };
}

export function appendGuidedTurn(
  previous: GuidedDraft | undefined,
  question: string,
  answer: string,
): GuidedDraft {
  return { ...previous, turns: [...(previous?.turns ?? []), { question, answer }].slice(-24) };
}
