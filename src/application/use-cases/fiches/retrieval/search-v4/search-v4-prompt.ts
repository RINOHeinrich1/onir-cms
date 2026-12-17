import type { SearchReadContext } from "@/application/ports/search-v2-reader";
import { observeSearchCatalog } from "@/domain/search-v2/search-catalog";
import type { SearchV3Error } from "@/domain/search-v3/search-intent";

export type SearchV4RepairRequest = Readonly<{
  previousIntent: string | null;
  errors: readonly (
    | SearchV3Error
    | {
        code: string;
        section: "plan" | "classes" | "filters" | "keywords" | "projection";
        index?: number;
        conditionIndex?: number;
        message?: string;
        expected?: string;
        received?: string;
      }
  )[];
}>;

export const SEARCH_V4_SYSTEM = `Tu es un planificateur de recherche Search V4.
Tu ne vois jamais les fiches individuelles : tu ne vois que le catalogue complet des classes, les champs filtrables et les champs projetables.

Tu dois produire uniquement ce JSON strict :
{
  "version": 1,
  "classes": ["<id de classe existante>"],
  "filters": [{"field":"fX","op":"<opérateur>","value":...}],
  "keywords": [{"text":"...","fields":["fX"],"synonyms":["..."]}],
  "projection": ["fX"]
}

Règles impératives :
- classes contient uniquement des IDs du catalogue fourni. Tu peux sélectionner plusieurs classes pour couvrir le besoin.
- Une classe est toujours un texte court et unique ; ne l'invente jamais dans le plan.
- Pour identifier les classes utiles, sélectionne celles dont les objets proposent la même utilité ou possèdent les mêmes effets que le besoin, même si le libellé diffère de la demande (ex: "appareil pour prendre des photos" → smartphone + appareil photo).
- filters utilise exactement les clés field (alias du catalogue) et op (opérateur). N'écris JAMAIS operator, alias ou fieldName.
- Formes exactes des filtres : exists={field,op}; eq/gt/gte/lt/lte={field,op,value}; between={field,op,min,max}; in={field,op,values}; match={field,op,mode,terms}.
- Pour un champ number, value/min/max/values doivent être des nombres JSON, jamais des chaînes.
- keywords est optionnel et peut être vide ([]) ; ce n'est jamais un filtre bloquant.
- projection est obligatoire et non vide ; elle contient uniquement des alias du catalogue fourni.
- au moins un des ensembles classes, filters ou keywords doit être non vide.
- En correction : lis message, expected et received, corrige exactement l'erreur et conserve les composants valides du plan.`;

export function buildSearchV4Prompt(
  context: SearchReadContext,
  question: string,
  repair?: SearchV4RepairRequest,
): string | null {
  const classes = context.classes ?? [];
  const allFields = [...observeSearchCatalog(context.catalog)];
  const filterFields = allFields.filter(
    (field) => field.type === "number" || field.type === "date",
  );
  if (allFields.length === 0) return null;
  return JSON.stringify({
    question,
    classes: classes.map((entry) => ({
      id: entry.id,
      label: entry.label,
      aliases: entry.aliases,
      description: entry.description,
    })),
    filterFields,
    projectionFields: allFields.map((field) => ({
      alias: field.alias,
      label: field.label,
      type: field.type,
    })),
    keywordFields: allFields.map((field) => ({
      alias: field.alias,
      label: field.label,
      type: field.type,
    })),
    filterContract: {
      keys: ["field", "op"],
      forbiddenKeys: ["operator", "alias", "fieldName"],
      shapes: {
        exists: ["field", "op"],
        eq: ["field", "op", "value"],
        gt: ["field", "op", "value"],
        gte: ["field", "op", "value"],
        lt: ["field", "op", "value"],
        lte: ["field", "op", "value"],
        between: ["field", "op", "min", "max"],
        in: ["field", "op", "values"],
        match: ["field", "op", "mode", "terms"],
      },
      numbers: "nombres JSON uniquement, jamais de chaîne",
    },
    ...(repair === undefined ? {} : { repair }),
  });
}
