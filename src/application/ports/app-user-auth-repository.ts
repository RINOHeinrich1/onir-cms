import type {
  AppUserAuthChallenge,
  AppUserAuthChallengePurpose,
  AppUserCredential,
  AppUserRegistration,
  AppUserRegistrationSource,
  AppUserSession,
} from "@/domain/entities/app-user-auth";

export type CreateAppUserCredentialInput = {
  appUserId: string;
  organizationId: string;
  linkId: string;
  email: string;
  passwordHash: string;
};

export type CreateAppUserRegistrationInput = {
  organizationId: string;
  appUserId: string;
  linkId: string;
  active: boolean;
  expiresAt: string | null;
  createdBy: string | null;
  source: AppUserRegistrationSource;
};

export type UpdateAppUserRegistrationPatch = {
  active?: boolean;
  expiresAt?: string | null;
  activatedAt?: string | null;
  deactivatedAt?: string | null;
};

export type CreateAppUserSessionInput = {
  /** Internal proof: true only after successful login challenge consumption. */
  twoFactorVerified?: boolean;
  credentialVersion: number;
  organizationId: string;
  appUserId: string;
  linkId: string;
  tokenHash: string;
  expiresAt: string;
  ip: string;
  userAgent: string;
};

export type CreateAppUserAuthChallengeInput = {
  /** Real HTTP issuance: bound count, atomically supersede prior code. */
  limitIssuance?: boolean;
  replacementChallengeId?: string;
  credentialVersion: number;
  organizationId: string;
  appUserId: string | null;
  linkId: string;
  purpose: AppUserAuthChallengePurpose;
  email: string;
  codeHash: string;
  expiresAt: string;
  maxAttempts: number;
  ip: string;
  userAgent: string;
};

export interface AppUserAuthRepository {
  findCredentialsByEmail(
    organizationId: string,
    linkId: string,
    email: string,
  ): Promise<AppUserCredential | null>;
  findCredentialsByUserId(
    organizationId: string,
    appUserId: string,
  ): Promise<AppUserCredential | null>;
  createCredentials(input: CreateAppUserCredentialInput): Promise<AppUserCredential>;
  setEmailVerified(organizationId: string, appUserId: string, verifiedAt: string): Promise<void>;
  recordLoginFailure(
    organizationId: string,
    appUserId: string,
    failedAttempts: number,
    lockedUntil: string | null,
    credentialVersion: number,
  ): Promise<void>;
  recordLoginSuccess(
    organizationId: string,
    appUserId: string,
    credentialVersion: number,
  ): Promise<void>;
  updatePassword(organizationId: string, appUserId: string, passwordHash: string): Promise<void>;

  createRegistration(input: CreateAppUserRegistrationInput): Promise<AppUserRegistration>;
  findRegistration(
    organizationId: string,
    linkId: string,
    appUserId: string,
  ): Promise<AppUserRegistration | null>;
  findRegistrationById(
    organizationId: string,
    registrationId: string,
  ): Promise<AppUserRegistration | null>;
  listRegistrations(
    organizationId: string,
    filter?: { linkId?: string | null; appUserId?: string | null },
  ): Promise<AppUserRegistration[]>;
  updateRegistration(
    organizationId: string,
    registrationId: string,
    patch: UpdateAppUserRegistrationPatch,
  ): Promise<AppUserRegistration | null>;

  createSession(input: CreateAppUserSessionInput): Promise<AppUserSession>;
  findSessionByTokenHash(tokenHash: string): Promise<AppUserSession | null>;
  touchSession(sessionId: string): Promise<void>;
  revokeSession(sessionId: string, revokedAt: string): Promise<void>;
  revokeSessionsForAppUser(
    organizationId: string,
    appUserId: string,
    linkId: string,
    revokedAt: string,
  ): Promise<number>;

  createChallenge(input: CreateAppUserAuthChallengeInput): Promise<AppUserAuthChallenge>;
  findChallengeById(
    organizationId: string,
    challengeId: string,
  ): Promise<AppUserAuthChallenge | null>;
  incrementChallengeAttempts(challengeId: string): Promise<number>;
  confirmChallengeDelivery(challenge: AppUserAuthChallenge): Promise<void>;
  consumeChallenge(
    challenge: AppUserAuthChallenge,
    codeHash: string,
  ): Promise<AppUserAuthChallenge | null>;
  countRecentChallenges(
    organizationId: string,
    linkId: string,
    email: string,
    since: string,
  ): Promise<number>;
}
