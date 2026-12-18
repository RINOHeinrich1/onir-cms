import type { BusinessViewError } from "@/domain/business-views/catalog";

export type BusinessViewDiagnosisCategory =
  | "schema_shape"
  | "field_scope"
  | "semantic_type"
  | "parameter"
  | "compilation"
  | "execution"
  | "compiler"
  | "confirmation"
  | "ai"
  | "unknown";

export type BusinessViewDiagnosis = Readonly<{
  category: BusinessViewDiagnosisCategory;
  rootCause: string;
  violatedRule: string;
  evidence: readonly {
    code: string;
    path: string;
    message: string;
    expected?: string;
    received?: string;
  }[];
  repairInstruction: {
    mustDo: readonly string[];
    mustNotDo: readonly string[];
  };
}>;

function categoryFor(code: string): BusinessViewDiagnosisCategory {
  if (["INVALID_JSON", "INVALID_PLAN"].includes(code)) return "schema_shape";
  if (["UNKNOWN_FIELD", "UNKNOWN_MODEL", "FORBIDDEN_FIELD"].includes(code)) return "field_scope";
  if (["MISSING_TEST_VARIABLE", "INVALID_TEST_VARIABLE", "UNKNOWN_PARAMETER"].includes(code))
    return "parameter";
  if (["COMPILATION_FAILED"].includes(code)) return "compilation";
  if (["EXECUTION_FAILED"].includes(code)) return "execution";
  if (["AI_FAILED"].includes(code)) return "ai";
  if (
    [
      "DSL_VERSION_UNSUPPORTED",
      "TYPE_MISMATCH",
      "UNSUPPORTED_OPERATOR",
      "INVALID_AGGREGATE",
      "INVALID_GROUPING",
      "INVALID_HAVING",
      "INVALID_ORDER",
      "PLAN_TOO_COMPLEX",
    ].includes(code)
  )
    return "semantic_type";
  return "unknown";
}

export function diagnoseBusinessViewErrors(
  errors: readonly BusinessViewError[],
  stage: "validation" | "compilation" | "execution" | "confirmation" = "validation",
): BusinessViewDiagnosis {
  const first = errors[0];
  const category =
    stage === "execution"
      ? "execution"
      : stage === "confirmation"
        ? "confirmation"
        : categoryFor(first?.code ?? "INVALID_PLAN");
  const paths = errors.map((error) => error.path).filter((path) => path !== "$");
  const selectPath = errors.some((error) => error.path.startsWith("plan.select"));
  const orderPath = errors.some((error) => error.path.startsWith("plan.orderBy"));
  const mustDo: string[] = [];
  const mustNotDo: string[] = [];
  if (selectPath) {
    mustDo.push('Réécrire plan.select sous la forme exacte [{ "alias": "...", "expr": <Expr> }].');
    mustNotDo.push("Ne pas utiliser plan.fields ni des objets sans alias/expr.");
  }
  if (orderPath) {
    mustDo.push(
      'Réécrire plan.orderBy sous la forme exacte [{ "target": "alias", "direction": "asc" | "desc" }].',
    );
    mustNotDo.push("Ne pas utiliser plan.sort ni la clé field dans orderBy.");
  }
  if (category === "schema_shape") {
    mustDo.push(
      "Respecter exactement le schéma DSL v1 : source, select/where/groupBy/metrics/having/orderBy/limit/parameters.",
    );
    mustNotDo.push(
      "Ne pas inventer de clés racine comme modelId, fields, filters ou sort.",
      "Ne pas produire de SQL.",
    );
  }
  if (category === "field_scope") {
    mustDo.push("Utiliser uniquement les alias de champs présents dans le catalogue fourni.");
    mustNotDo.push("Ne pas inventer de champ ni élargir le périmètre.");
  }
  if (category === "parameter") {
    mustDo.push(
      "Déclarer chaque paramètre dans plan.parameters et fournir sa valeur factice dans testVariables.",
    );
    mustNotDo.push("Ne pas utiliser de paramètre non déclaré.");
  }
  if (category === "semantic_type") {
    mustDo.push("Respecter le type du champ et les opérateurs autorisés pour ce champ.");
    mustNotDo.push("Ne pas utiliser un opérateur incompatible avec le type.");
  }
  if (category === "compilation") {
    mustDo.push(
      "Identifier le sous-arbre DSL à l’origine de l’erreur de compilation et vérifier le SQL compilé.",
    );
    mustNotDo.push("Ne pas réécrire arbitrairement les composants valides du plan.");
  }
  if (category === "execution") {
    mustDo.push(
      "Lire l’erreur PostgreSQL (dbCode/dbMessage), vérifier le SQL compilé et corriger le plan ou signaler un bug compilateur.",
    );
    mustNotDo.push("Ne pas ignorer l’erreur SQL ni régénérer un plan sans rapport avec l’erreur.");
  }
  if (category === "ai") {
    mustDo.push(
      "Réessayer l’appel IA ; si la réponse reste vide, réduire la taille du contexte ou changer de modèle.",
    );
    mustNotDo.push("Ne pas modifier le plan tant qu’aucune réponse IA exploitable n’a été reçue.");
  }
  if (category === "confirmation") {
    mustDo.push(
      "Corriger le plan ou les critères pour que le résultat réponde réellement à la question.",
    );
    mustNotDo.push("Ne pas simplement reformuler la confirmation sans corriger le calcul.");
  }
  if (mustDo.length === 0)
    mustDo.push("Corriger précisément les erreurs listées sans modifier les composants valides.");
  if (mustNotDo.length === 0) mustNotDo.push("Ne pas modifier les composants valides du plan.");
  return {
    category,
    rootCause: first?.message ?? "Erreur inconnue.",
    violatedRule: first ? `${first.code} à ${first.path}` : "Contrat DSL v1",
    evidence: errors.map((error) => ({
      code: error.code,
      path: error.path,
      message: error.message,
      ...(error.expected === undefined ? {} : { expected: error.expected }),
      ...(error.received === undefined ? {} : { received: error.received }),
    })),
    repairInstruction: { mustDo, mustNotDo },
  };
}
