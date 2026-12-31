import { createHash } from "node:crypto";
import { ConflictError, ValidationError } from "@/application/errors";

export const TEMPLATE_OPTIONS_PAGE_SIZE = 12;
const CURSOR_MAX_LENGTH = 1024;
const HEX = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type IdentifiedRecommendation = Readonly<{
  identity: Readonly<{ publisherId: string; key: string; version: string }>;
}>;

export type TemplateOptionsPageInfo = Readonly<{
  returned: number;
  total: number;
  pageSize: number;
  hasMore: boolean;
  nextCursor: string | null;
}>;

type DecodedCursor = Readonly<{
  revisionId: string;
  offset: number;
  basis: string;
}>;

function decodeCursor(raw: string): DecodedCursor {
  if (raw.length === 0 || raw.length > CURSOR_MAX_LENGTH)
    throw new ValidationError("Curseur invalide");
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    throw new ValidationError("Curseur invalide");
  }
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    Object.keys(parsed).some((key) => !["v", "revisionId", "offset", "basis"].includes(key)) ||
    (parsed as { v?: unknown }).v !== 1 ||
    typeof (parsed as { revisionId?: unknown }).revisionId !== "string" ||
    !UUID.test((parsed as { revisionId: string }).revisionId) ||
    !Number.isSafeInteger((parsed as { offset?: unknown }).offset) ||
    ((parsed as { offset: number }).offset as number) < 0 ||
    typeof (parsed as { basis?: unknown }).basis !== "string" ||
    !HEX.test((parsed as { basis: string }).basis)
  )
    throw new ValidationError("Curseur invalide");
  const cursor = parsed as { revisionId: string; offset: number; basis: string };
  return { revisionId: cursor.revisionId, offset: cursor.offset, basis: cursor.basis };
}

function encodeCursor(cursor: DecodedCursor): string {
  return Buffer.from(JSON.stringify({ v: 1, ...cursor }), "utf8").toString("base64url");
}

function catalogBasis(entries: readonly IdentifiedRecommendation[]): string {
  return createHash("sha256")
    .update(
      entries
        .map(
          (entry) =>
            `${entry.identity.publisherId}\u0000${entry.identity.key}\u0000${entry.identity.version}`,
        )
        .join("\n"),
    )
    .digest("hex");
}

/** Pagination stable du classement déterministe : le curseur est opaque et
 * lié à la révision ainsi qu'à la liste ordonnée du catalogue courant. */
export function pageTemplateRecommendations<T extends IdentifiedRecommendation>(
  all: readonly T[],
  revisionId: string,
  rawCursor?: string | null,
): { items: readonly T[]; page: TemplateOptionsPageInfo } {
  const basis = catalogBasis(all);
  let offset = 0;
  if (rawCursor !== undefined && rawCursor !== null && rawCursor !== "") {
    const cursor = decodeCursor(rawCursor);
    if (cursor.revisionId !== revisionId)
      throw new ConflictError("La révision du parcours a changé. Rechargez les modèles.");
    if (cursor.basis !== basis)
      throw new ConflictError("Le catalogue des modèles a changé. Rechargez les modèles.");
    if (cursor.offset > all.length) throw new ValidationError("Curseur invalide");
    offset = cursor.offset;
  }
  const items = all.slice(offset, offset + TEMPLATE_OPTIONS_PAGE_SIZE);
  const nextOffset = offset + items.length;
  const hasMore = nextOffset < all.length;
  return {
    items,
    page: {
      returned: items.length,
      total: all.length,
      pageSize: TEMPLATE_OPTIONS_PAGE_SIZE,
      hasMore,
      nextCursor: hasMore ? encodeCursor({ revisionId, offset: nextOffset, basis }) : null,
    },
  };
}
