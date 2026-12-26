import { validateAppUserPassword } from "@/domain/entities/app-user-auth";

/** Pas d'identité, de hash ni de version choisis par le client. */
export type AccountPasswordChange = { currentPassword: string; newPassword: string };
export function parseAccountPasswordChange(value: unknown): AccountPasswordChange | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (
    Object.keys(body).some((key) => key !== "currentPassword" && key !== "newPassword") ||
    typeof body.currentPassword !== "string" ||
    body.currentPassword.length < 1 ||
    body.currentPassword.length > 200 ||
    typeof body.newPassword !== "string" ||
    validateAppUserPassword(body.newPassword) !== null ||
    body.currentPassword === body.newPassword
  )
    return null;
  return { currentPassword: body.currentPassword, newPassword: body.newPassword };
}
export type AccountPasswordResult =
  | { status: "ok" }
  | { status: "invalid" | "limited" | "unauthorized" | "uncertain"; message: string };
