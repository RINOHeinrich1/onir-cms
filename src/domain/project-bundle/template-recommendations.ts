import type { ProjectTemplateCatalogEntry } from "@/domain/project-template-catalog";
import type {
  ProjectBriefOrientationValue,
  ProjectTemplateRecommendation,
  ProjectTemplateRecommendationBucket,
} from "./brief-framing";

type RankingInput = Readonly<{
  request: string;
  brief: Readonly<{
    name: string;
    objective: string;
    audience: string;
    orientation: string | null;
    requestedCapabilities: readonly string[];
    preferredTemplate?: Readonly<{ publisherId: string; key: string; version?: string }>;
  }>;
  framing: Readonly<{
    orientations: readonly ProjectBriefOrientationValue[];
    intentions: readonly string[];
    assumptions: readonly string[];
  }>;
  limit?: number;
}>;

const MIN_TOKEN = 3;
const STOP_WORDS = new Set([
  "les",
  "des",
  "une",
  "pour",
  "avec",
  "dans",
  "sur",
  "par",
  "aux",
  "est",
  "sont",
  "que",
  "qui",
  "mon",
  "mes",
  "nos",
  "notre",
  "vos",
  "votre",
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "utiliser",
  "veux",
  "souhaite",
  "projet",
  "site",
]);

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr");
}

function tokens(value: string): Set<string> {
  const result = new Set<string>();
  for (const raw of normalize(value).split(/[^a-z0-9]+/)) {
    if (raw.length >= MIN_TOKEN && !STOP_WORDS.has(raw)) result.add(raw);
  }
  return result;
}

function matchedTerm(
  term: string,
  contextText: string,
  contextTokens: ReadonlySet<string>,
): boolean {
  const normalized = normalize(term).trim();
  if (normalized.length < MIN_TOKEN) return false;
  if (contextText.includes(normalized)) return true;
  const termTokens = [...tokens(normalized)];
  return termTokens.length > 0 && termTokens.every((token) => contextTokens.has(token));
}

function bucketOf(entry: ProjectTemplateCatalogEntry): ProjectTemplateRecommendationBucket {
  if (
    entry.knowledge === "verified_manifest" &&
    entry.availability === "installed" &&
    entry.compatibility === "compatible"
  )
    return "installed_compatible";
  if (
    entry.knowledge === "verified_manifest" &&
    entry.availability === "available" &&
    entry.compatibility === "compatible"
  )
    return entry.installationAllowed ? "available_install_required" : "requires_permission";
  if (entry.knowledge === "descriptive_only" || entry.availability === "known_without_package")
    return "known_without_package";
  return "incompatible_or_unavailable";
}

const BUCKET_ORDER: Record<ProjectTemplateRecommendationBucket, number> = {
  installed_compatible: 0,
  available_install_required: 1,
  requires_permission: 2,
  known_without_package: 3,
  incompatible_or_unavailable: 4,
};

/** Priorité de blocage : options compatibles réellement utilisables d'abord
 * (installées ou disponibles avec droit d'installation), puis les catégories
 * séparées (droits manquants, connus sans package, incompatibles). */
const BUCKET_TIER: Record<ProjectTemplateRecommendationBucket, number> = {
  installed_compatible: 0,
  available_install_required: 0,
  requires_permission: 1,
  known_without_package: 2,
  incompatible_or_unavailable: 3,
};

function scoreEntry(
  entry: ProjectTemplateCatalogEntry,
  contextText: string,
  contextTokens: ReadonlySet<string>,
  input: RankingInput,
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  const recommendation = entry.recommendation;
  if (recommendation !== null) {
    let metadataMatches = 0;
    if (recommendation.orientations !== undefined) {
      const matches = recommendation.orientations.filter((orientation) =>
        input.framing.orientations.includes(orientation),
      ).length;
      if (matches > 0) {
        score += 4 * matches;
        reasons.push("orientation_match");
      } else {
        score -= 3;
        reasons.push("orientation_mismatch");
      }
    }
    const fieldWeights: readonly [
      "keywords" | "useCases" | "industries" | "audiences",
      number,
      string,
    ][] = [
      ["keywords", 3, "metadata_keyword"],
      ["useCases", 2, "metadata_use_case"],
      ["industries", 2, "metadata_industry"],
      ["audiences", 2, "metadata_audience"],
    ];
    for (const [field, weight, reason] of fieldWeights) {
      const values = recommendation[field];
      if (values === undefined) continue;
      const count = values.filter((value) => matchedTerm(value, contextText, contextTokens)).length;
      if (count > 0) {
        score += weight * count;
        metadataMatches += count;
        reasons.push(reason);
      }
    }
    if (recommendation.scope === "specialized") {
      if (metadataMatches > 0) {
        score += 2;
        reasons.push("specialized_match");
      } else {
        score -= 1;
        reasons.push("specialized_no_match");
      }
    }
  }
  if (
    input.brief.preferredTemplate !== undefined &&
    input.brief.preferredTemplate.publisherId === entry.publisherId &&
    input.brief.preferredTemplate.key === entry.key &&
    (input.brief.preferredTemplate.version === undefined ||
      input.brief.preferredTemplate.version === entry.version)
  ) {
    score += 1;
    reasons.push("preferred_hint");
  }
  if (entry.availability === "installed" && entry.compatibility === "compatible")
    reasons.push("installed_tiebreak");
  return { score, reasons };
}

/** Classement technique déterministe, sans appel IA supplémentaire. La
 * pertinence (métadonnées déclaratives + orientations) prime ; à pertinence
 * égale, installé compatible avant disponible, puis connu, puis incompatible. */
export function rankProjectTemplateRecommendations(
  entries: readonly ProjectTemplateCatalogEntry[],
  input: RankingInput,
): ProjectTemplateRecommendation[] {
  const contextText = normalize(
    [
      input.request,
      input.brief.name,
      input.brief.objective,
      input.brief.audience,
      input.brief.requestedCapabilities.join(" "),
      input.framing.intentions.join(" "),
      input.framing.assumptions.join(" "),
    ].join(" "),
  );
  const contextTokens = tokens(contextText);
  const scored = entries.map((entry) => {
    const bucket = bucketOf(entry);
    const { score, reasons } = scoreEntry(entry, contextText, contextTokens, input);
    return { entry, bucket, score, reasons: reasons.slice(0, 12) };
  });
  scored.sort((a, b) => {
    const tierDiff = BUCKET_TIER[a.bucket] - BUCKET_TIER[b.bucket];
    if (tierDiff !== 0) return tierDiff;
    if (a.score !== b.score) return b.score - a.score;
    const bucketDiff = BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket];
    if (bucketDiff !== 0) return bucketDiff;
    const keyA = `${a.entry.publisherId}\u0000${a.entry.key}\u0000${a.entry.version}\u0000${a.entry.templateId ?? ""}`;
    const keyB = `${b.entry.publisherId}\u0000${b.entry.key}\u0000${b.entry.version}\u0000${b.entry.templateId ?? ""}`;
    return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
  });
  const limit = Math.max(1, Math.min(entries.length, Math.trunc(input.limit ?? 12)));
  return scored.slice(0, limit).map(({ entry, bucket, reasons }, index) => ({
    rank: index + 1,
    bucket,
    identity: {
      publisherId: entry.publisherId,
      key: entry.key,
      version: entry.version,
    },
    name: entry.name,
    description: entry.description,
    origin: entry.origin,
    knowledge: entry.knowledge,
    availability: entry.availability,
    compatibility: entry.compatibility,
    healthStatus: entry.healthStatus,
    selectable: bucket === "installed_compatible" && entry.selectable,
    installationAllowed: entry.installationAllowed,
    installationRequired: bucket === "available_install_required",
    recommendation: entry.recommendation,
    technical: entry.technical,
    diagnostics: [...entry.diagnostics],
    reasons,
  }));
}
