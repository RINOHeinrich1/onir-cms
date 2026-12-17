import type { AiClient } from "@/application/ports/ai-client";
import type { ClassificationRepository } from "@/application/ports/classification-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import {
  type ClassificationClass,
  type ClassificationMethod,
  classificationObservation,
  normalizeClassificationLabel,
  validateClassificationLabel,
} from "@/domain/classification/classification";
import type { TemplateField } from "@/domain/entities/chat-template";

const CLASSIFICATION_SYSTEM = `Tu classes une fiche dans exactement une classe courte et unique.
Tu dois choisir une classe existante du catalogue si elle convient.
Tu ne crées une nouvelle classe que si aucune classe existante ne convient.
Une classe est un texte court (ex: "smartphone", "tâche", "contrat"), pas une phrase ni une marque.
Réponds uniquement en JSON: {"classId":"<id existant ou null>","newClass":{"label":"...","description":"..."}|null}.
Si tu choisis un classId existant, newClass doit être null. Si tu proposes une nouvelle classe, classId doit être null.`;

export type ProcessClassificationDependencies = {
  fiches: FicheRepository;
  classes: ClassificationRepository;
  ai?: AiClient | null;
};

function analysisObservation(fiche: Awaited<ReturnType<FicheRepository["findById"]>>) {
  if (fiche === null) return {};
  const fields: readonly TemplateField[] = fiche.definition?.fields ?? [];
  if (fields.length === 0) {
    return Object.fromEntries(
      Object.entries(fiche.data).filter(
        ([, value]) =>
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean" ||
          (Array.isArray(value) && value.every((entry) => typeof entry === "string")),
      ),
    );
  }
  return classificationObservation(fields, fiche.data, (field) =>
    ["text", "textarea", "select", "multi", "number", "url", "email", "date"].includes(field.type),
  );
}

export async function listClassificationClasses(
  deps: Pick<ProcessClassificationDependencies, "classes">,
  organizationId: string,
): Promise<ClassificationClass[]> {
  return deps.classes.list(organizationId);
}

export async function createClassificationClass(
  deps: Pick<ProcessClassificationDependencies, "classes">,
  organizationId: string,
  input: { label?: unknown; description?: unknown; aliases?: unknown },
): Promise<ClassificationClass> {
  const label = validateClassificationLabel(input.label);
  if (label === null) throw new Error("Libellé de classe invalide");
  const existing = await deps.classes.findByLabelOrAlias(organizationId, label);
  if (existing !== null) return existing;
  return deps.classes.create(organizationId, {
    label,
    description: typeof input.description === "string" ? input.description : "",
    aliases: Array.isArray(input.aliases)
      ? input.aliases.filter((entry): entry is string => typeof entry === "string")
      : [],
  });
}

export async function assignFicheClass(
  deps: Pick<ProcessClassificationDependencies, "fiches" | "classes">,
  organizationId: string,
  ficheId: string,
  classId: string,
  method: ClassificationMethod = "user",
): Promise<ClassificationClass> {
  const fiche = await deps.fiches.findById(organizationId, ficheId);
  if (fiche === null) throw new Error("Fiche introuvable");
  const classificationClass = await deps.classes.findById(organizationId, classId);
  if (classificationClass === null) throw new Error("Classe introuvable");
  await deps.classes.assignToFiche(organizationId, ficheId, classId, method);
  return classificationClass;
}

type ParsedPlan = {
  classId: string | null;
  newClass: { label: string; description: string } | null;
};

function parseClassificationPlan(raw: string): ParsedPlan | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const classId =
    typeof record.classId === "string" && record.classId.trim() !== ""
      ? record.classId.trim()
      : null;
  let newClass: ParsedPlan["newClass"] = null;
  if (record.newClass !== null && record.newClass !== undefined) {
    if (typeof record.newClass !== "object" || Array.isArray(record.newClass)) return null;
    const entry = record.newClass as Record<string, unknown>;
    const label = validateClassificationLabel(entry.label);
    if (label === null) return null;
    newClass = {
      label,
      description:
        typeof entry.description === "string" ? entry.description.trim().slice(0, 4000) : "",
    };
  }
  if ((classId === null) === (newClass === null)) return null;
  return { classId, newClass };
}

export function buildClassificationPrompt(
  classes: readonly ClassificationClass[],
  observation: Record<string, unknown>,
): string {
  return JSON.stringify({
    instruction:
      "Choisis exactement une classe existante pour cette fiche, ou propose une nouvelle classe courte si aucune ne convient. Utilise les IDs du catalogue fourni.",
    classes: classes.map((entry) => ({
      id: entry.id,
      label: entry.label,
      aliases: entry.aliases,
      description: entry.description,
    })),
    fiche: observation,
  });
}

export async function classifyFicheWithAi(
  deps: ProcessClassificationDependencies,
  organizationId: string,
  ficheId: string,
  options: { signal?: AbortSignal } = {},
): Promise<ClassificationClass> {
  const fiche = await deps.fiches.findById(organizationId, ficheId);
  if (fiche === null) throw new Error("Fiche introuvable");
  const classes = await deps.classes.list(organizationId);
  if (deps.ai === undefined || deps.ai === null) throw new Error("Service IA indisponible");
  const prompt = buildClassificationPrompt(classes, analysisObservation(fiche));
  const raw = await deps.ai.complete({
    system: CLASSIFICATION_SYSTEM,
    messages: [{ role: "user", content: prompt }],
    structured: true,
    reasoning: "disabled",
    maxTokens: 512,
    singleAttempt: true,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const plan = parseClassificationPlan(raw);
  if (plan === null) throw new Error("Réponse IA de classification invalide");
  let selected: ClassificationClass | null = null;
  if (plan.classId !== null) {
    selected = classes.find((entry) => entry.id === plan.classId) ?? null;
    if (selected === null) {
      // Tolérance : l'IA a pu utiliser le libellé à la place de l'ID.
      selected = await deps.classes.findByLabelOrAlias(organizationId, plan.classId);
    }
  } else if (plan.newClass !== null) {
    selected = await deps.classes.findByLabelOrAlias(organizationId, plan.newClass.label);
    if (selected === null) {
      selected = await deps.classes.create(organizationId, {
        label: plan.newClass.label,
        description: plan.newClass.description,
        aliases: [plan.newClass.label],
      });
    }
  }
  if (selected === null) throw new Error("Classe déterminée introuvable");
  await deps.classes.assignToFiche(organizationId, ficheId, selected.id, "ai", {
    ficheRevision: `${fiche.id}:${fiche.createdAt}:${normalizeClassificationLabel(selected.label)}`,
  });
  return selected;
}
