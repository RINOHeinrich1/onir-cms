export type PreviewNodeEvidence = {
  path: string;
  tag: string;
  id: string | null;
  attributes: Record<string, string>;
  text: string;
  styles: Record<string, string>;
  parentPath: string | null;
};

export type EvidenceQuery = {
  ids: string[];
  texts: string[];
  attributes: Record<string, string>;
  styles: Record<string, string>;
};

export type PreviewCandidate = {
  node: PreviewNodeEvidence;
  score: number;
  reasons: string[];
};

export type EvidenceConfidence = "verified" | "probable" | "ambiguous" | "not_found";

export function normalizeEvidenceText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeColor(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  const shortHex = /^#([0-9a-f]{3})$/.exec(trimmed);
  if (shortHex !== null) {
    const [r, g, b] = (shortHex[1] ?? "").split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(trimmed);
  if (rgb === null) return null;
  return `#${rgb
    .slice(1)
    .map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0"))
    .join("")}`;
}

export function normalizeUnit(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

function valuesFor(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  return [];
}

export function buildEvidenceQuery(
  changes: Array<{ before: unknown; after: unknown }>,
): EvidenceQuery {
  const ids = new Set<string>();
  const texts = new Set<string>();
  const attributes: Record<string, string> = {};
  const styles: Record<string, string> = {};
  for (const change of changes) {
    const afterValues = valuesFor(change.after);
    const beforeValues = valuesFor(change.before);
    for (const value of [...afterValues, ...beforeValues]) {
      const color = normalizeColor(value);
      const normalized = normalizeUnit(value);
      if (color !== null) {
        if (value === afterValues[0]) styles["background-color"] = color;
        continue;
      }
      if (/^[a-z0-9_-]{2,}$/i.test(normalized) && normalized.includes("_")) ids.add(normalized);
      if (normalized !== "") {
        texts.add(value);
        texts.add(normalized);
      }
    }
  }
  return {
    ids: [...ids],
    texts: [...texts],
    attributes,
    styles,
  };
}

function scoreNode(node: PreviewNodeEvidence, query: EvidenceQuery): PreviewCandidate | null {
  const reasons: string[] = [];
  let score = 0;
  if (node.id !== null && query.ids.includes(node.id)) {
    score += 100;
    reasons.push("ID exact");
  }
  const normalizedText = normalizeEvidenceText(node.text);
  for (const text of query.texts) {
    const normalized = normalizeEvidenceText(text);
    if (normalized !== "" && normalizedText.includes(normalized)) {
      score += 30;
      reasons.push("texte exact");
      break;
    }
  }
  for (const [name, expected] of Object.entries(query.attributes)) {
    if (node.attributes[name] === expected) {
      score += 35;
      reasons.push(`attribut ${name}`);
    }
  }
  for (const [name, expected] of Object.entries(query.styles)) {
    const actual = node.styles[name];
    if (actual === undefined) continue;
    const actualValue = normalizeColor(actual) ?? normalizeUnit(actual);
    const expectedValue = normalizeColor(expected) ?? normalizeUnit(expected);
    if (actualValue === expectedValue) {
      score += 35;
      reasons.push(`style ${name}`);
    }
  }
  if (score === 0) return null;
  return { node, score, reasons };
}

export function rankPreviewCandidates(
  nodes: PreviewNodeEvidence[],
  query: EvidenceQuery,
): PreviewCandidate[] {
  return nodes
    .map((node) => scoreNode(node, query))
    .filter((candidate): candidate is PreviewCandidate => candidate !== null)
    .sort((left, right) => right.score - left.score);
}

function isAncestorPath(parent: string, child: string): boolean {
  return child.startsWith(`${parent} > `);
}

function sameReasons(left: PreviewCandidate, right: PreviewCandidate): boolean {
  const leftReasons = new Set(left.reasons);
  const rightReasons = new Set(right.reasons);
  return (
    leftReasons.size === rightReasons.size &&
    [...leftReasons].every((reason) => rightReasons.has(reason))
  );
}

export function dedupeAncestorCandidates(candidates: PreviewCandidate[]): PreviewCandidate[] {
  return candidates.filter((candidate) => {
    const descendant = candidates.find(
      (other) =>
        other !== candidate &&
        isAncestorPath(candidate.node.path, other.node.path) &&
        sameReasons(candidate, other),
    );
    return descendant === undefined;
  });
}

export function evidenceConfidence(candidates: PreviewCandidate[]): EvidenceConfidence {
  if (candidates.length === 0) return "not_found";
  const best = candidates[0];
  if (best === undefined) return "not_found";
  const next = candidates[1];
  if (best.score >= 100 || (best.score >= 35 && next === undefined)) return "verified";
  if (next === undefined || best.score > next.score) return "probable";
  return "ambiguous";
}
