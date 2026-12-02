import { createHmac, timingSafeEqual } from "node:crypto";
import { sessionSecret } from "@/infrastructure/config/app-secrets";

/** Cookie HttpOnly de continuité d'identité pour l'historique OTP. */
export const CHAT_HISTORY_COOKIE = "onir_chat_history";

/** Durée de la session visiteur OTP. */
export const CHAT_HISTORY_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type ChatHistorySession = {
  version: 1;
  organizationId: string;
  linkId: string;
  email: string;
  verifiedAt: string;
  expiresAt: number;
};

function signature(payload: string): string {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

/** Crée un jeton signé ; l'identité n'est jamais acceptée depuis le client. */
export function createChatHistorySession(input: {
  organizationId: string;
  linkId: string;
  email: string;
  verifiedAt: string;
  ttlMs?: number;
}): string {
  const payload: ChatHistorySession = {
    version: 1,
    organizationId: input.organizationId,
    linkId: input.linkId,
    email: input.email.trim().toLowerCase(),
    verifiedAt: input.verifiedAt,
    expiresAt: Date.now() + (input.ttlMs ?? CHAT_HISTORY_SESSION_TTL_MS),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${encoded}.${signature(encoded)}`;
}

/** Vérifie signature et expiration ; retourne null au moindre doute. */
export function verifyChatHistorySession(token: string | undefined): ChatHistorySession | null {
  if (token === undefined || token === "") return null;
  const separator = token.lastIndexOf(".");
  if (separator <= 0) return null;
  const encoded = token.slice(0, separator);
  const provided = Buffer.from(token.slice(separator + 1));
  const expected = Buffer.from(signature(encoded));
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown;
    if (parsed === null || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (
      record.version !== 1 ||
      typeof record.organizationId !== "string" ||
      typeof record.linkId !== "string" ||
      typeof record.email !== "string" ||
      typeof record.verifiedAt !== "string" ||
      typeof record.expiresAt !== "number" ||
      !Number.isFinite(record.expiresAt) ||
      record.expiresAt <= Date.now()
    ) {
      return null;
    }
    return {
      version: 1,
      organizationId: record.organizationId,
      linkId: record.linkId,
      email: record.email.trim().toLowerCase(),
      verifiedAt: record.verifiedAt,
      expiresAt: record.expiresAt,
    };
  } catch {
    return null;
  }
}

export function chatHistoryCookieOptions(): {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(CHAT_HISTORY_SESSION_TTL_MS / 1000),
  };
}
