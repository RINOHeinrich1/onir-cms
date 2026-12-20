import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ConflictError, ValidationError } from "@/application/errors";
import type { MembershipRepository } from "@/application/ports/membership-repository";
import type { UserRepository } from "@/application/ports/user-repository";
import type { MemberDto } from "@/application/use-cases/organizations/manage-members";
import { normalizeEmail, type Role } from "@/domain/entities/user";
import { hashPassword, MIN_PASSWORD_LENGTH } from "@/domain/password";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CreateUserCommand = {
  email: string;
  password: string;
  role: Role;
  actif?: boolean;
  memberships?: { organizationId: string; role: Role }[];
};

export type CreateUserDependencies = {
  users: UserRepository;
  memberships: MembershipRepository;
};

/**
 * US-USERS-001 / ADR-0025 §3 — création d'un utilisateur dans l'organisation
 * active : le compte est global, le rôle est porté par la membership.
 * `users.role` reste un miroir legacy (affichage/compatibilité).
 */
export async function createUser(
  deps: CreateUserDependencies,
  actor: Actor,
  input: CreateUserCommand,
): Promise<MemberDto> {
  assertCan(actor, "users:create");
  const organizationId = organizationOf(actor);

  const email = normalizeEmail(input.email);
  if (!EMAIL_PATTERN.test(email)) {
    throw new ValidationError("Adresse email invalide");
  }
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new ValidationError(
      `Mot de passe trop court (${MIN_PASSWORD_LENGTH} caractères minimum)`,
    );
  }

  const existing = await deps.users.findByEmail(email);
  if (existing !== null) {
    throw new ConflictError("Un utilisateur avec cet email existe déjà");
  }

  const requested =
    actor.isSuperAdmin && input.memberships !== undefined && input.memberships.length > 0
      ? input.memberships
      : [{ organizationId, role: input.role }];
  const unique = new Map<string, Role>();
  for (const membership of requested) unique.set(membership.organizationId, membership.role);
  const memberships = [...unique.entries()].map(([organizationIdItem, role]) => ({
    organizationId: organizationIdItem,
    role,
  }));
  if (memberships.length === 0) throw new ValidationError("Au moins une organisation est requise");
  const primaryRole =
    memberships.find((m) => m.organizationId === organizationId)?.role ??
    memberships[0]?.role ??
    input.role;
  if (deps.users.createWithMemberships !== undefined) {
    const user = await deps.users.createWithMemberships(
      {
        email,
        passwordHash: hashPassword(input.password),
        role: primaryRole,
        mustChangePassword: true,
        actif: actor.isSuperAdmin ? (input.actif ?? true) : true,
      },
      memberships,
    );
    return {
      userId: user.id,
      email: user.email,
      role: primaryRole,
      isSuperAdmin: user.isSuperAdmin,
      actif: user.actif,
      mustChangePassword: user.mustChangePassword,
      createdAt: user.createdAt,
    };
  }
  const user = await deps.users.create({
    email,
    passwordHash: hashPassword(input.password),
    role: primaryRole,
    mustChangePassword: true,
    actif: actor.isSuperAdmin ? (input.actif ?? true) : true,
  });
  try {
    let membershipRole = primaryRole;
    for (const membershipInput of memberships) {
      const membership = await deps.memberships.upsert({
        organizationId: membershipInput.organizationId,
        userId: user.id,
        role: membershipInput.role,
        createdBy: actor.id,
      });
      if (membershipInput.organizationId === organizationId) membershipRole = membership.role;
    }
    return {
      userId: user.id,
      email: user.email,
      role: membershipRole,
      isSuperAdmin: user.isSuperAdmin,
      actif: user.actif,
      mustChangePassword: user.mustChangePassword,
      createdAt: user.createdAt,
    };
  } catch (error) {
    await deps.users.delete(user.id);
    throw error;
  }
}
