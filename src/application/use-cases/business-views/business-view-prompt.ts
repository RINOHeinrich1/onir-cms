import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import {
  BUSINESS_VIEW_DSL_VERSION,
  BUSINESS_VIEW_PLAN_JSON_SCHEMA,
} from "@/domain/business-views/dsl";

export const BUSINESS_VIEW_SYSTEM = `Tu es un planificateur de vues métier ONIR-CMS.
Tu produis uniquement un JSON strict conforme au DSL v1.
Tu ne produis jamais de SQL. Tu ne peux utiliser que les modèles, champs, relations et opérateurs fournis.
Trois sorties possibles : kind="plan", kind="clarification", kind="impossible".
Pour kind="plan", tu fournis plan + testVariables (valeurs factices valides pour tous les paramètres).
Pour kind="clarification", tu poses une question précise et tu n'inventes pas de réponse.
Pour kind="impossible", tu expliques précisément ce qui manque.
N'utilise jamais un champ en dehors du périmètre fourni.
Les seules clés d'un filtre de comparaison sont kind, op, left, right/values/min/max.
Filtres optionnels : pour une vue filtrable, déclare chaque filtre optionnel avec required:false et nullable:true, conserve-les dans un where en AND, et ne simule jamais des filtres optionnels avec OR. Le compilateur neutralise automatiquement un paramètre nullable à NULL ($param IS NULL OR condition). Pour la limite, utilise un paramètre optionnel limite avec runtimeDefaults ou laisse le fallback borné.`;

function catalogForPrompt(catalog: BusinessViewCatalog): unknown {
  return {
    organizationId: catalog.organizationId,
    maxLimit: catalog.maxLimit,
    models: catalog.models.map((model) => ({
      modelId: model.modelId,
      modelVersion: model.modelVersion,
      label: model.label,
      fields: model.fields.map((field) => ({
        alias: field.alias,
        label: field.label,
        type: field.type,
        nullable: field.nullable,
        filterable: field.filterable,
        groupable: field.groupable,
        aggregatable: field.aggregatable,
        operators: field.operators,
      })),
    })),
    relations: catalog.relations,
  };
}

export function buildBusinessViewPrompt(
  catalog: BusinessViewCatalog,
  question: string,
  repair?: {
    previousPlan: string;
    errors: readonly unknown[];
    diagnosis?: unknown;
    lockedSections?: Record<string, string>;
  },
  retryGuidance?: unknown,
): string {
  return JSON.stringify({
    task: "Générer une vue métier depuis la question et le catalogue.",
    dslVersion: BUSINESS_VIEW_DSL_VERSION,
    jsonSchema: BUSINESS_VIEW_PLAN_JSON_SCHEMA,
    question,
    catalog: catalogForPrompt(catalog),
    outputRules: {
      retryGuidanceRule:
        "Si retryGuidance est fourni, respecte mustDo et mustNotDo issus de l'analyse des tentatives précédentes.",
      requiredEnvelope:
        'Toute réponse doit commencer par dslVersion:1 et kind:"plan"|"clarification"|"impossible". Ne jamais omettre dslVersion.',
      planKind: '{"dslVersion":1,"kind":"plan","plan":{...},"testVariables":{...}}',
      clarificationKind:
        '{"dslVersion":1,"kind":"clarification","question":"...","reasons":["..."]}',
      impossibleKind: '{"dslVersion":1,"kind":"impossible","reason":"...","missingFields":[]}',
      testVariables: "une valeur factice typée pour chaque paramètre déclaré",
      lockedSectionsRule:
        "Les sections listées dans repair.lockedSections sont déjà valides : ne les modifie pas, corrige uniquement les sections en erreur.",
      filterExample:
        '{"kind":"compare","op":"gte","left":{"kind":"field","field":"alias"},"right":{"kind":"param","name":"dateDebut"}}',
    },
    ...(repair === undefined ? {} : { repair }),
    ...(retryGuidance === undefined ? {} : { retryGuidance }),
  });
}

export function buildBusinessViewExplanationPrompt(
  question: string,
  plan: unknown,
  testParameters: Readonly<Record<string, unknown>>,
  testResult: Readonly<{
    status: string;
    rowCount: number;
    emptyResult: boolean;
    columns: readonly { key: string; type: string }[];
    sampleRows?: readonly unknown[][];
  }>,
): string {
  return JSON.stringify({
    task: "Après exécution automatique du test avec les données factices, confirme ou non que le calcul répond à la question, puis rédige l'explication en langage naturel.",
    question,
    plan,
    testPerformed: {
      data: testParameters,
      executed: true,
      status: testResult.status,
      rowCount: testResult.rowCount,
      emptyResult: testResult.emptyResult,
      columns: testResult.columns,
      sampleRows: testResult.sampleRows ?? [],
    },
    outputRules: {
      json: '{"planSummary":"...","modelsUsed":[{"modelId":"...","label":"...","version":1}],"columnsUsed":[{"field":"...","label":"...","role":"..."}],"selectionCriteria":["..."],"testPerformed":{"data":{},"executed":true,"rowCount":0,"emptyResult":false},"answersQuestion":true,"confirmation":"...","whyItAnswers":"...","assumptions":[],"limitations":[]}',
      confirmationRule:
        "answersQuestion est un booléen strict. Si false, explique pourquoi le plan ne répond pas à la question.",
    },
  });
}
