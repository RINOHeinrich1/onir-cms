/**
 * Entités du mode d’identification « utilisateur inscrit » (ADR-0177).
 * Séparées volontairement de `app_users` (profil/contact) et des comptes
 * internes ONIR-CMS (`users`).
 */

export type AppUserCredential = {
  appUserId: string;
  organizationId: string;
  linkId: string;
  email: string;
  passwordHash: string;
  credentialVersion: number;
  personalTwoFactor: boolean;
  emailVerifiedAt: string | null;
  failedAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AppUserRegistrationSource = "self_signup" | "admin" | "invitation" | "import";

export type AppUserRegistration = {
  id: string;
  organizationId: string;
  appUserId: string;
  linkId: string;
  active: boolean;
  expiresAt: string | null;
  registeredAt: string;
  activatedAt: string | null;
  deactivatedAt: string | null;
  createdBy: string | null;
  source: AppUserRegistrationSource;
};

export type AppUserRegistrationStatus = "pending" | "active" | "disabled" | "expired";

export function appUserRegistrationStatus(
  registration: Pick<AppUserRegistration, "active" | "expiresAt"> & {
    deactivatedAt?: string | null;
  },
  now: Date = new Date(),
): AppUserRegistrationStatus {
  if (!registration.active) {
    return (registration.deactivatedAt ?? null) === null ? "pending" : "disabled";
  }
  if (
    registration.expiresAt !== null &&
    new Date(registration.expiresAt).getTime() <= now.getTime()
  ) {
    return "expired";
  }
  return "active";
}

export function isAppUserRegistrationUsable(
  registration:
    | (Pick<AppUserRegistration, "active" | "expiresAt"> & {
        deactivatedAt?: string | null;
      })
    | null,
  now: Date = new Date(),
): boolean {
  if (registration === null) return false;
  return appUserRegistrationStatus(registration, now) === "active";
}

export type AppUserSession = {
  credentialVersion: number;
  id: string;
  organizationId: string;
  appUserId: string;
  linkId: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastSeenAt: string | null;
  ip: string;
  userAgent: string;
};

export type AppUserAuthChallengePurpose = "email_verification" | "login_two_factor";

export type AppUserAuthChallenge = {
  /** Null uniquement pour les anciens challenges sans preuve de version, refusés. */
  credentialVersion: number | null;
  id: string;
  organizationId: string;
  appUserId: string | null;
  linkId: string;
  purpose: AppUserAuthChallengePurpose;
  email: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  maxAttempts: number;
  consumedAt: string | null;
  deliveryConfirmed: boolean;
  ip: string;
  userAgent: string;
  createdAt: string;
};

export const APP_USER_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeAppUserEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidAppUserEmail(value: string): boolean {
  const email = normalizeAppUserEmail(value);
  return email.length <= 320 && APP_USER_EMAIL_PATTERN.test(email);
}

export function validateAppUserPassword(value: unknown): string | null {
  if (typeof value !== "string") return "Mot de passe requis";
  if (value.length < 8) return "Le mot de passe doit contenir au moins 8 caractères";
  if (value.length > 200) return "Mot de passe trop long";
  return null;
}

export type AppUserRegistrationSetting = {
  registrationRequiresApproval: boolean;
  registrationTwoFactorRequired: boolean;
};

export function parseRegistrationSettings(
  source: Record<string, unknown>,
): AppUserRegistrationSetting {
  return {
    registrationRequiresApproval: source.registrationRequiresApproval === true,
    registrationTwoFactorRequired: source.registrationTwoFactorRequired === true,
  };
}

export function effectiveTwoFactorRequired(
  setting: AppUserRegistrationSetting,
  personalTwoFactor: boolean,
): boolean {
  return setting.registrationTwoFactorRequired || personalTwoFactor;
}
