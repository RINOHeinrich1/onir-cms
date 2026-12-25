import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";
import { BadGatewayError, ForbiddenError, ValidationError } from "@/application/errors";
import type { AppUserAuthRepository } from "@/application/ports/app-user-auth-repository";
import type { AppUserRepository } from "@/application/ports/app-user-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { EmailSettingsRepository } from "@/application/ports/email-settings-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import { resolveEmailTransport } from "@/application/use-cases/email/email-settings-service";
import type { AppUser } from "@/domain/entities/app-user";
import {
  type AppUserAuthChallengePurpose,
  type AppUserCredential,
  type AppUserRegistration,
  type AppUserSession,
  appUserRegistrationStatus,
  effectiveTwoFactorRequired,
  isAppUserRegistrationUsable,
  isValidAppUserEmail,
  normalizeAppUserEmail,
  validateAppUserPassword,
} from "@/domain/entities/app-user-auth";
import { type ChatLink, type ChatLinkChannel, channelsForLink } from "@/domain/entities/chat";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { hashLinkToken } from "@/domain/link-token";
import { validateTemplateData } from "@/domain/validate-template-data";
import {
  hashAppUserPassword,
  verifyAppUserPassword,
} from "@/infrastructure/auth/app-user-password";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { smtpEmailSender } from "@/infrastructure/email/smtp-email-sender";

const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_LOGIN_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

export type AppUserAuthDependencies = {
  links: ChatLinkRepository;
  organizations: OrganizationRepository;
  appUsers: AppUserRepository;
  auth: AppUserAuthRepository;
  emailSettings: EmailSettingsRepository;
  fiches?: FicheCollecteRepository;
};

export type AppUserAuthRequestContext = {
  ip: string;
  userAgent: string;
};

function codeHash(code: string): string {
  return createHmac("sha256", sessionSecret()).update(code).digest("hex");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

function emailCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export async function loadRegisteredLink(
  deps: AppUserAuthDependencies,
  token: string,
): Promise<{ link: ChatLink; channel: ChatLinkChannel }> {
  if (typeof token !== "string" || token.trim() === "") {
    throw new ValidationError("Lien invalide");
  }
  const link = await deps.links.findByTokenHash(hashLinkToken(token.trim()));
  if (link === null || !link.actif) throw new ValidationError("Lien invalide ou révoqué");
  if (link.expiresAt !== null && new Date(link.expiresAt).getTime() <= Date.now()) {
    throw new ValidationError("Lien expiré");
  }
  const org = await deps.organizations.findById(link.organizationId);
  if (org === null || org.suspendedAt !== null)
    throw new ValidationError("Lien invalide ou révoqué");
  if (link.type !== "standard") {
    throw new ValidationError("Mode d’identification indisponible pour ce type de lien");
  }
  const channel = channelsForLink(link).page;
  if (!channel.enabled || channel.identificationMode !== "registered") {
    throw new ValidationError("Mode d’identification indisponible");
  }
  return { link, channel };
}

export async function tryEmailTransport(deps: AppUserAuthDependencies, organizationId: string) {
  try {
    return await resolveEmailTransport(deps.emailSettings, organizationId);
  } catch {
    return null;
  }
}

export async function sendAuthCode(
  deps: AppUserAuthDependencies,
  input: {
    organizationId: string;
    link: ChatLink;
    to: string;
    code: string;
    purpose:
      | AppUserAuthChallengePurpose
      | "account_two_factor_enable"
      | "account_two_factor_disable";
  },
): Promise<void> {
  const transport = await tryEmailTransport(deps, input.organizationId);
  if (transport === null) throw new BadGatewayError("Service email indisponible");
  const label = input.link.label.trim() === "" ? "votre application" : input.link.label.trim();
  const isLogin = input.purpose === "login_two_factor";
  const isAccount = input.purpose.startsWith("account_two_factor_");
  const operation = input.purpose === "account_two_factor_enable" ? "activation" : "désactivation";
  const subject = isAccount
    ? `Confirmation sécurité (${operation}) — ${label}`
    : isLogin
      ? `Code de connexion — ${label}`
      : `Vérification de votre email — ${label}`;
  const text = `Votre code de ${isAccount ? "confirmation de " + operation : isLogin ? "connexion" : "vérification"} est : ${input.code}\n\nIl expire dans 10 minutes et ne peut être utilisé qu'une fois.`;
  try {
    await smtpEmailSender(transport).send({
      to: input.to,
      subject,
      text,
      html: `<p>${text.replace(/\n/g, "<br>")}</p>`,
    });
  } catch {
    // Sanitized last-delivery status for administration; never record a code or recipient.
    await deps.emailSettings
      .recordTest(
        transport.source === "organization" ? input.organizationId : null,
        false,
        "Échec d’un envoi d’authentification",
      )
      .catch(() => undefined);
    throw new BadGatewayError("L'envoi du code a échoué, réessayez dans un instant");
  }
  await deps.emailSettings
    .recordTest(transport.source === "organization" ? input.organizationId : null, true, null)
    .catch(() => undefined);
}

function registrationError(registration: AppUserRegistration | null): never {
  if (registration === null) throw new ForbiddenError("Inscription requise pour cette application");
  const status = appUserRegistrationStatus(registration);
  if (status === "pending") {
    throw new ForbiddenError("Votre inscription est en attente de validation administrateur");
  }
  if (status === "expired") throw new ForbiddenError("Votre inscription a expiré");
  throw new ForbiddenError("Votre inscription est désactivée");
}

function requireUsableRegistration(registration: AppUserRegistration | null): AppUserRegistration {
  if (!isAppUserRegistrationUsable(registration)) registrationError(registration);
  return registration as AppUserRegistration;
}

async function createSession(
  deps: AppUserAuthDependencies,
  link: ChatLink,
  appUserId: string,
  credentialVersion: number,
  context: AppUserAuthRequestContext,
  twoFactorVerified = false,
): Promise<{ session: AppUserSession; token: string }> {
  const token = newSessionToken();
  const session = await deps.auth.createSession({
    organizationId: link.organizationId,
    appUserId,
    linkId: link.id,
    tokenHash: hashSessionToken(token),
    credentialVersion,
    twoFactorVerified,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    ip: context.ip,
    userAgent: context.userAgent,
  });
  return { session, token };
}

export type AppUserAuthView = {
  appUserId: string;
  email: string;
  nom: string;
  prenom: string;
};

async function authView(
  deps: AppUserAuthDependencies,
  organizationId: string,
  appUserId: string,
): Promise<AppUserAuthView> {
  const appUser = await deps.appUsers.findById(organizationId, appUserId);
  return {
    appUserId,
    email: appUser?.email ?? "",
    nom: appUser?.nom ?? "",
    prenom: appUser?.prenom ?? "",
  };
}

// ---------------------------------------------------------------------------
// Inscription / vérification / connexion
// ---------------------------------------------------------------------------

async function sendEmailVerification(
  deps: AppUserAuthDependencies,
  input: {
    link: ChatLink;
    appUserId: string;
    credentialVersion: number;
    email: string;
    context: AppUserAuthRequestContext;
    replacementChallengeId?: string;
    previousCodeHash?: string;
  },
): Promise<
  | { step: "verify_email"; challengeId: string; expiresAt: string }
  | { step: "pending_approval"; message: string }
> {
  const transport = await tryEmailTransport(deps, input.link.organizationId);
  if (transport === null) {
    return {
      step: "pending_approval",
      message:
        "Votre compte est créé. Aucun transport email valide n’est configuré : un administrateur doit activer votre inscription.",
    };
  }
  let code = emailCode();
  while (codeHash(code) === input.previousCodeHash) code = emailCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  const challenge = await deps.auth.createChallenge({
    limitIssuance: true,
    ...(input.replacementChallengeId === undefined
      ? {}
      : { replacementChallengeId: input.replacementChallengeId }),
    organizationId: input.link.organizationId,
    appUserId: input.appUserId,
    linkId: input.link.id,
    purpose: "email_verification",
    credentialVersion: input.credentialVersion,
    email: input.email,
    codeHash: codeHash(code),
    expiresAt,
    maxAttempts: MAX_ATTEMPTS,
    ip: input.context.ip,
    userAgent: input.context.userAgent,
  });
  await sendAuthCode(deps, {
    organizationId: input.link.organizationId,
    link: input.link,
    to: input.email,
    code,
    purpose: "email_verification",
  });
  await deps.auth.confirmChallengeDelivery(challenge);
  return { step: "verify_email", challengeId: challenge.id, expiresAt };
}

export async function registerAppUser(
  deps: AppUserAuthDependencies,
  input: {
    token: string;
    email: string;
    password: unknown;
    nom?: string;
    prenom?: string;
    consentement?: boolean;
    profileData?: Record<string, unknown>;
    context: AppUserAuthRequestContext;
  },
): Promise<
  | { step: "verify_email"; challengeId: string; expiresAt: string }
  | { step: "pending_approval"; message: string }
  | { step: "login"; message: string }
> {
  const { link, channel } = await loadRegisteredLink(deps, input.token);
  const email = normalizeAppUserEmail(input.email);
  if (!isValidAppUserEmail(email)) throw new ValidationError("Email invalide");
  const passwordError = validateAppUserPassword(input.password);
  if (passwordError !== null) throw new ValidationError(passwordError);
  if (channel.confidentialiteId !== null && input.consentement !== true) {
    throw new ValidationError("Vous devez accepter la politique de confidentialité");
  }
  const existing = await deps.auth.findCredentialsByEmail(link.organizationId, link.id, email);
  if (existing !== null) {
    if (!verifyAppUserPassword(input.password as string, existing.passwordHash)) {
      throw new ValidationError("Un compte existe déjà pour cet email. Connectez-vous.");
    }
    if (existing.emailVerifiedAt !== null) {
      let existingRegistration = await deps.auth.findRegistration(
        link.organizationId,
        link.id,
        existing.appUserId,
      );
      if (existingRegistration === null) {
        existingRegistration = await deps.auth.createRegistration({
          organizationId: link.organizationId,
          appUserId: existing.appUserId,
          linkId: link.id,
          active: false,
          expiresAt: null,
          createdBy: null,
          source: "self_signup",
        });
      }
      const existingStatus = appUserRegistrationStatus(existingRegistration);
      if (existingStatus === "disabled") {
        throw new ForbiddenError("Votre inscription à cette application est désactivée");
      }
      if (existingStatus === "expired") {
        throw new ForbiddenError("Votre inscription à cette application a expiré");
      }
      if (existingStatus === "pending") {
        return {
          step: "pending_approval",
          message:
            "Votre email est vérifié. Votre inscription à cette application est en attente de validation par un administrateur.",
        };
      }
      return {
        step: "login",
        message: "Votre compte est déjà actif sur cette application. Connectez-vous.",
      };
    }
    const existingRegistration = await deps.auth.findRegistration(
      link.organizationId,
      link.id,
      existing.appUserId,
    );
    if (existingRegistration === null) {
      await deps.auth.createRegistration({
        organizationId: link.organizationId,
        appUserId: existing.appUserId,
        linkId: link.id,
        active: false,
        expiresAt: null,
        createdBy: null,
        source: "self_signup",
      });
    }
    return sendEmailVerification(deps, {
      link,
      appUserId: existing.appUserId,
      credentialVersion: existing.credentialVersion,
      email,
      context: input.context,
    });
  }

  let appUser = await findOrCreateRegisteredAppUser(deps, link, email, input.nom, input.prenom);
  const profileModel =
    link.profileModelId === null || link.profileModelId === undefined
      ? null
      : await resolveProfileModel(deps, link.organizationId, link.profileModelId);
  const validatedProfile = validateProfileData(profileModel, input.profileData ?? {});
  if (profileModel !== null) {
    appUser =
      (await deps.appUsers.update(link.organizationId, appUser.id, {
        profileModelId: profileModel.id,
        profileModelVersion: profileModel.version,
        profileData: validatedProfile,
      })) ?? appUser;
  }
  const createdCredential = await deps.auth.createCredentials({
    appUserId: appUser.id,
    organizationId: link.organizationId,
    linkId: link.id,
    email,
    passwordHash: hashAppUserPassword(input.password as string),
  });
  const existingRegistration = await deps.auth.findRegistration(
    link.organizationId,
    link.id,
    appUser.id,
  );
  if (existingRegistration === null) {
    await deps.auth.createRegistration({
      organizationId: link.organizationId,
      appUserId: appUser.id,
      linkId: link.id,
      active: false,
      expiresAt: null,
      createdBy: null,
      source: "self_signup",
    });
  }

  return sendEmailVerification(deps, {
    link,
    appUserId: appUser.id,
    credentialVersion: createdCredential.credentialVersion,
    email,
    context: input.context,
  });
}

async function resolveProfileModel(
  deps: AppUserAuthDependencies,
  organizationId: string,
  modelId: string,
) {
  if (deps.fiches === undefined) {
    throw new ValidationError("Modèle de profil indisponible");
  }
  const model = await deps.fiches.findById(organizationId, modelId);
  if (model === null) throw new ValidationError("Modèle de profil introuvable");
  return model;
}

function validateProfileData(
  model: Awaited<ReturnType<typeof resolveProfileModel>> | null,
  data: Record<string, unknown>,
): Record<string, unknown> {
  if (model === null) return {};
  if (Object.keys(data).length === 0) return {};
  const definition: TemplateDefinition = {
    key: model.key,
    label: model.label,
    description: model.description,
    systemPrompt: "validation",
    fields: model.fields,
    statuses: model.statuses,
    renderTemplate: model.renderTemplate || "{{fields}}",
  };
  const result = validateTemplateData(definition, data);
  if (!result.ok) throw new ValidationError(result.errors.join(" ; "));
  return result.value;
}

async function findOrCreateRegisteredAppUser(
  deps: AppUserAuthDependencies,
  link: ChatLink,
  email: string,
  nom?: string,
  prenom?: string,
): Promise<AppUser> {
  const existing = await deps.appUsers.findByEmail(link.organizationId, link.id, email);
  if (existing !== null) return existing;
  return deps.appUsers.create(link.organizationId, {
    nom: nom?.trim() || email.split("@")[0] || email,
    prenom: prenom?.trim() ?? "",
    nature: "physique",
    email,
    activite: "",
    fonction: "",
    detail: "",
    createdBy: null,
    origine: "libre",
    lienId: link.id,
    profileModelId: link.profileModelId ?? null,
    profileModelVersion: null,
    profileData: {},
  });
}

async function consumeAuthChallenge(
  deps: AppUserAuthDependencies,
  input: {
    token: string;
    challengeId: string;
    code: string;
    purpose: AppUserAuthChallengePurpose;
  },
): Promise<{
  link: ChatLink;
  challenge: Awaited<ReturnType<AppUserAuthRepository["findChallengeById"]>> & object;
}> {
  const { link } = await loadRegisteredLink(deps, input.token);
  if (!/^\d{6}$/.test(input.code.trim())) throw new ValidationError("Code invalide");
  const challenge = await deps.auth.findChallengeById(link.organizationId, input.challengeId);
  if (challenge === null || challenge.linkId !== link.id || challenge.purpose !== input.purpose) {
    throw new ValidationError("Code invalide ou expiré");
  }
  if (!challenge.deliveryConfirmed) throw new ValidationError("Code invalide ou expiré");
  if (challenge.consumedAt !== null) throw new ValidationError("Code déjà utilisé");
  if (new Date(challenge.expiresAt).getTime() <= Date.now())
    throw new ValidationError("Code expiré");
  if (challenge.attempts >= challenge.maxAttempts) throw new ValidationError("Trop de tentatives");
  const consumed = await deps.auth.consumeChallenge(challenge, codeHash(input.code.trim()));
  if (consumed === null) {
    throw new ValidationError("Code invalide ou expiré");
  }
  return { link, challenge: consumed };
}

export async function verifyAppUserEmail(
  deps: AppUserAuthDependencies,
  input: { token: string; challengeId: string; code: string },
): Promise<{ status: "active" | "pending_approval" }> {
  const { link, challenge } = await consumeAuthChallenge(deps, {
    token: input.token,
    challengeId: input.challengeId,
    code: input.code,
    purpose: "email_verification",
  });
  if (challenge.appUserId === null) throw new ValidationError("Code invalide ou expiré");
  const appUserId = challenge.appUserId;
  await deps.auth.setEmailVerified(link.organizationId, appUserId, new Date().toISOString());
  const registration = await deps.auth.findRegistration(link.organizationId, link.id, appUserId);
  if (registration === null) throw new ForbiddenError("Inscription requise pour cette application");
  if (link.registrationRequiresApproval === true) {
    return { status: "pending_approval" };
  }
  if (!registration.active) {
    if (
      registration.deactivatedAt !== null ||
      (registration.expiresAt !== null && new Date(registration.expiresAt).getTime() <= Date.now())
    ) {
      throw new ForbiddenError("Votre inscription est désactivée ou expirée");
    }
    await deps.auth.updateRegistration(link.organizationId, registration.id, {
      active: true,
      activatedAt: new Date().toISOString(),
      deactivatedAt: null,
    });
  }
  return { status: "active" };
}

export async function resendAppUserVerification(
  deps: AppUserAuthDependencies,
  input: { token: string; challengeId: string; context: AppUserAuthRequestContext },
): Promise<
  | { step: "verify_email"; challengeId: string; expiresAt: string }
  | { step: "pending_approval"; message: string }
> {
  const { link } = await loadRegisteredLink(deps, input.token);
  const challenge = await deps.auth.findChallengeById(link.organizationId, input.challengeId);
  if (
    challenge === null ||
    challenge.linkId !== link.id ||
    challenge.purpose !== "email_verification" ||
    challenge.appUserId === null ||
    challenge.consumedAt !== null ||
    !challenge.deliveryConfirmed
  ) {
    throw new ValidationError("Demande de code invalide");
  }
  const credentials = await deps.auth.findCredentialsByUserId(
    link.organizationId,
    challenge.appUserId,
  );
  if (credentials === null || credentials.credentialVersion !== challenge.credentialVersion)
    throw new ValidationError("Demande de code invalide");
  if (credentials.linkId !== link.id || credentials.email !== challenge.email)
    throw new ValidationError("Demande de code invalide");
  if (credentials.emailVerifiedAt !== null) throw new ValidationError("Email déjà vérifié");
  const registration = await deps.auth.findRegistration(
    link.organizationId,
    link.id,
    challenge.appUserId,
  );
  if (
    registration === null ||
    ["disabled", "expired"].includes(appUserRegistrationStatus(registration))
  )
    registrationError(registration);
  return sendEmailVerification(deps, {
    link,
    appUserId: challenge.appUserId,
    credentialVersion: credentials.credentialVersion,
    email: challenge.email,
    context: input.context,
    replacementChallengeId: challenge.id,
    previousCodeHash: challenge.codeHash,
  });
}

export async function resendAppUserAuthOtp(
  deps: AppUserAuthDependencies,
  input: { token: string; challengeId: string; context: AppUserAuthRequestContext },
): Promise<
  | { step: "verify_email"; challengeId: string; expiresAt: string }
  | { step: "two_factor"; challengeId: string; expiresAt: string }
  | { step: "pending_approval"; message: string }
> {
  const { link } = await loadRegisteredLink(deps, input.token);
  const challenge = await deps.auth.findChallengeById(link.organizationId, input.challengeId);
  if (challenge === null || challenge.linkId !== link.id || challenge.appUserId === null) {
    throw new ValidationError("Demande de code invalide");
  }
  if (challenge.purpose === "email_verification") {
    return resendAppUserVerification(deps, input);
  }
  if (
    challenge.credentialVersion === null ||
    challenge.consumedAt !== null ||
    !challenge.deliveryConfirmed ||
    Date.parse(challenge.expiresAt) <= Date.now() ||
    challenge.attempts >= challenge.maxAttempts
  )
    throw new ValidationError("Demande de code invalide ou expirée");
  const registration = await deps.auth.findRegistration(
    link.organizationId,
    link.id,
    challenge.appUserId,
  );
  requireUsableRegistration(registration);
  const transport = await tryEmailTransport(deps, link.organizationId);
  if (transport === null) throw new BadGatewayError("Configuration email indisponible");
  let code = emailCode();
  while (codeHash(code) === challenge.codeHash) code = emailCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  const newChallenge = await deps.auth.createChallenge({
    limitIssuance: true,
    replacementChallengeId: challenge.id,
    organizationId: link.organizationId,
    appUserId: challenge.appUserId,
    linkId: link.id,
    purpose: "login_two_factor",
    credentialVersion: challenge.credentialVersion,
    email: challenge.email,
    codeHash: codeHash(code),
    expiresAt,
    maxAttempts: MAX_ATTEMPTS,
    ip: input.context.ip,
    userAgent: input.context.userAgent,
  });
  await sendAuthCode(deps, {
    organizationId: link.organizationId,
    link,
    to: challenge.email,
    code,
    purpose: "login_two_factor",
  });
  await deps.auth.confirmChallengeDelivery(newChallenge);
  return { step: "two_factor", challengeId: newChallenge.id, expiresAt };
}

export async function loginAppUser(
  deps: AppUserAuthDependencies,
  input: {
    token: string;
    email: string;
    password: unknown;
    context: AppUserAuthRequestContext;
  },
): Promise<
  | { step: "verify_email"; challengeId: string; expiresAt: string; email: string }
  | { step: "pending_approval"; message: string }
  | { step: "two_factor"; challengeId: string; expiresAt: string }
  | {
      step: "authenticated";
      sessionToken: string;
      expiresAt: string;
      user: AppUserAuthView;
    }
> {
  const { link } = await loadRegisteredLink(deps, input.token);
  const email = normalizeAppUserEmail(input.email);
  const password = typeof input.password === "string" ? input.password : "";
  if (!isValidAppUserEmail(email) || password === "") {
    throw new ValidationError("Email ou mot de passe incorrect");
  }
  const credentials = await deps.auth.findCredentialsByEmail(link.organizationId, link.id, email);
  if (credentials === null) throw new ValidationError("Email ou mot de passe incorrect");
  if (
    credentials.lockedUntil !== null &&
    new Date(credentials.lockedUntil).getTime() > Date.now()
  ) {
    throw new ForbiddenError("Compte temporairement bloqué, réessayez plus tard");
  }
  if (!verifyAppUserPassword(password, credentials.passwordHash)) {
    const failures = credentials.failedAttempts + 1;
    const lockedUntil =
      failures >= MAX_LOGIN_FAILURES ? new Date(Date.now() + LOCK_MS).toISOString() : null;
    await deps.auth.recordLoginFailure(
      link.organizationId,
      credentials.appUserId,
      failures,
      lockedUntil,
      credentials.credentialVersion,
    );
    throw new ValidationError("Email ou mot de passe incorrect");
  }
  await deps.auth.recordLoginSuccess(
    link.organizationId,
    credentials.appUserId,
    credentials.credentialVersion,
  );
  const registration = await deps.auth.findRegistration(
    link.organizationId,
    link.id,
    credentials.appUserId,
  );
  if (registration === null) {
    throw new ForbiddenError("Inscription requise pour cette application");
  }
  const registrationStatus = appUserRegistrationStatus(registration);
  if (credentials.emailVerifiedAt === null) {
    if (registrationStatus === "disabled") {
      throw new ForbiddenError("Votre inscription à cette application est désactivée");
    }
    if (registrationStatus === "expired") {
      throw new ForbiddenError("Votre inscription à cette application a expiré");
    }
    const verification = await sendEmailVerification(deps, {
      link,
      appUserId: credentials.appUserId,
      credentialVersion: credentials.credentialVersion,
      email,
      context: input.context,
    });
    if (verification.step === "pending_approval") {
      throw new ForbiddenError(verification.message);
    }
    return {
      step: "verify_email",
      challengeId: verification.challengeId,
      expiresAt: verification.expiresAt,
      email,
    };
  }
  if (registrationStatus === "pending") {
    return {
      step: "pending_approval",
      message:
        "Votre email est vérifié. Votre inscription à cette application est en attente de validation par un administrateur.",
    };
  }
  if (registrationStatus === "disabled") {
    throw new ForbiddenError("Votre inscription à cette application est désactivée");
  }
  if (registrationStatus === "expired") {
    throw new ForbiddenError("Votre inscription à cette application a expiré");
  }
  if (
    effectiveTwoFactorRequired(
      {
        registrationTwoFactorRequired: link.registrationTwoFactorRequired === true,
        registrationRequiresApproval: link.registrationRequiresApproval === true,
      },
      credentials.personalTwoFactor,
    )
  ) {
    if ((await tryEmailTransport(deps, link.organizationId)) === null)
      throw new BadGatewayError("Double authentification requise, service email indisponible");
    const code = emailCode();
    const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
    const challenge = await deps.auth.createChallenge({
      limitIssuance: true,
      organizationId: link.organizationId,
      appUserId: credentials.appUserId,
      linkId: link.id,
      purpose: "login_two_factor",
      credentialVersion: credentials.credentialVersion,
      email,
      codeHash: codeHash(code),
      expiresAt,
      maxAttempts: MAX_ATTEMPTS,
      ip: input.context.ip,
      userAgent: input.context.userAgent,
    });
    await sendAuthCode(deps, {
      organizationId: link.organizationId,
      link,
      to: email,
      code,
      purpose: "login_two_factor",
    });
    await deps.auth.confirmChallengeDelivery(challenge);
    return { step: "two_factor", challengeId: challenge.id, expiresAt };
  }
  const { session, token: sessionToken } = await createSession(
    deps,
    link,
    credentials.appUserId,
    credentials.credentialVersion,
    input.context,
  );
  return {
    step: "authenticated",
    sessionToken,
    expiresAt: session.expiresAt,
    user: await authView(deps, link.organizationId, credentials.appUserId),
  };
}

export async function verifyAppUserTwoFactor(
  deps: AppUserAuthDependencies,
  input: {
    token: string;
    challengeId: string;
    code: string;
    context: AppUserAuthRequestContext;
  },
): Promise<{
  step: "authenticated";
  sessionToken: string;
  expiresAt: string;
  user: AppUserAuthView;
}> {
  const currentLink = await loadRegisteredLink(deps, input.token);
  if ((await tryEmailTransport(deps, currentLink.link.organizationId)) === null)
    throw new BadGatewayError("Double authentification requise, service email indisponible");
  const { link, challenge } = await consumeAuthChallenge(deps, {
    token: input.token,
    challengeId: input.challengeId,
    code: input.code,
    purpose: "login_two_factor",
  });
  if (challenge.appUserId === null || challenge.credentialVersion === null)
    throw new ValidationError("Code invalide ou expiré");
  const registration = await deps.auth.findRegistration(
    link.organizationId,
    link.id,
    challenge.appUserId,
  );
  requireUsableRegistration(registration);
  const { session, token: sessionToken } = await createSession(
    deps,
    link,
    challenge.appUserId,
    challenge.credentialVersion,
    input.context,
    true,
  );
  return {
    step: "authenticated",
    sessionToken,
    expiresAt: session.expiresAt,
    user: await authView(deps, link.organizationId, challenge.appUserId),
  };
}

export async function logoutAppUser(
  deps: AppUserAuthDependencies,
  sessionToken: string | null,
): Promise<void> {
  if (sessionToken === null || sessionToken.trim() === "") return;
  const session = await deps.auth.findSessionByTokenHash(hashSessionToken(sessionToken.trim()));
  if (session === null) return;
  await deps.auth.revokeSession(session.id, new Date().toISOString());
}

export type AppUserSessionState = {
  session: AppUserSession;
  credentials: AppUserCredential;
  registration: AppUserRegistration;
  appUser: AppUser;
};

export async function getAppUserSessionState(
  deps: AppUserAuthDependencies,
  sessionToken: string | null,
  expected?: { organizationId?: string; linkId?: string; appUserId?: string },
): Promise<AppUserSessionState | null> {
  if (sessionToken === null || sessionToken.trim() === "") return null;
  const session = await deps.auth.findSessionByTokenHash(hashSessionToken(sessionToken.trim()));
  if (session === null || session.revokedAt !== null) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) return null;
  if (
    expected?.organizationId !== undefined &&
    session.organizationId !== expected.organizationId
  ) {
    return null;
  }
  if (expected?.linkId !== undefined && session.linkId !== expected.linkId) return null;
  if (expected?.appUserId !== undefined && session.appUserId !== expected.appUserId) return null;
  const [credentials, registration, appUser] = await Promise.all([
    deps.auth.findCredentialsByUserId(session.organizationId, session.appUserId),
    deps.auth.findRegistration(session.organizationId, session.linkId, session.appUserId),
    deps.appUsers.findById(session.organizationId, session.appUserId),
  ]);
  if (
    credentials === null ||
    registration === null ||
    appUser === null ||
    credentials.linkId !== session.linkId ||
    credentials.emailVerifiedAt === null ||
    credentials.credentialVersion !== session.credentialVersion
  )
    return null;
  if (!isAppUserRegistrationUsable(registration)) return null;
  await deps.auth.touchSession(session.id);
  return { session, credentials, registration, appUser };
}

export function sessionTokenFromHeaders(headers: Headers): string | null {
  const authorization = headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    const token = authorization.slice(7).trim();
    if (token !== "") return token;
  }
  const cookie = headers.get("cookie");
  if (cookie === null) return null;
  for (const part of cookie.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName === "app_user_session") return decodeURIComponent(rawValue.join("="));
  }
  return null;
}

export const APP_USER_SESSION_COOKIE = "app_user_session";

export async function getRegisteredSessionForLink(
  deps: AppUserAuthDependencies,
  linkToken: string,
  sessionToken: string | null,
): Promise<AppUserSessionState | null> {
  const { link } = await loadRegisteredLink(deps, linkToken);
  return getAppUserSessionState(deps, sessionToken, {
    organizationId: link.organizationId,
    linkId: link.id,
  });
}
