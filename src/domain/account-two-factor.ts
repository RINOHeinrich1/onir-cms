/** ADR-0197 M04. This contract is for the host, never for a third-party iframe. */
export type AccountTwoFactorState = {
  personal: boolean;
  mandatory: boolean;
  effective: boolean;
  /** Resolvable configuration, not a guarantee of delivery. */
  smtpConfigured: boolean;
};
export type AccountTwoFactorCommand =
  | { action: "start"; enable: boolean; currentPassword: string }
  | { action: "resend"; challengeId: string }
  | { action: "confirm"; challengeId: string; code: string };

export function parseAccountTwoFactorCommand(input: unknown): AccountTwoFactorCommand | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const v = input as Record<string, unknown>;
  const exact = (keys: string[]) =>
    Object.keys(v).length === keys.length && keys.every((key) => Object.hasOwn(v, key));
  const uuid = (id: unknown): id is string =>
    typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
  if (
    v.action === "start" &&
    exact(["action", "enable", "currentPassword"]) &&
    typeof v.enable === "boolean" &&
    typeof v.currentPassword === "string" &&
    v.currentPassword.length > 0 &&
    v.currentPassword.length <= 200
  )
    return { action: "start", enable: v.enable, currentPassword: v.currentPassword };
  if (v.action === "resend" && exact(["action", "challengeId"]) && uuid(v.challengeId))
    return { action: "resend", challengeId: v.challengeId };
  if (
    v.action === "confirm" &&
    exact(["action", "challengeId", "code"]) &&
    uuid(v.challengeId) &&
    typeof v.code === "string" &&
    /^\d{6}$/.test(v.code)
  )
    return { action: "confirm", challengeId: v.challengeId, code: v.code };
  return null;
}
