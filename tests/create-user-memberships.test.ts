import { describe, expect, it, vi } from "vitest";
import type { MembershipRepository } from "@/application/ports/membership-repository";
import type { UserRepository } from "@/application/ports/user-repository";
import { createUser } from "@/application/use-cases/users/create-user";
import { updateUser } from "@/application/use-cases/users/update-user";
import type { User } from "@/domain/entities/user";

function makeUser(): User {
  return {
    id: "u1",
    email: "new@example.com",
    role: "admin",
    isSuperAdmin: false,
    lastActiveOrganizationId: "org-a",
    mustChangePassword: true,
    actif: true,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}
function deps() {
  const users: UserRepository = {
    findById: async () => null,
    findByEmail: async () => null,
    list: async () => [],
    listAll: async () => [],
    create: vi.fn(async () => makeUser()),
    createWithMemberships: vi.fn(async () => makeUser()),
    updateWithMemberships: vi.fn(async () => makeUser()),
    update: async () => null,
    delete: async () => true,
    updateLastOrganization: async () => undefined,
    countSuperAdmins: async () => 1,
  };
  const memberships: MembershipRepository = {
    findRole: async () => null,
    findByOrganizationAndUser: async () => null,
    listForUser: async () => [],
    listForOrganization: async () => [],
    upsert: vi.fn(async (input) => ({
      ...input,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    })),
    updateRole: async () => null,
    remove: async () => true,
    countAdmins: async () => 1,
    countForUser: async () => 1,
  };
  return { users, memberships };
}
const SUPER = { id: "super", role: "admin" as const, organizationId: "org-a", isSuperAdmin: true };
const ADMIN = { id: "admin", role: "admin" as const, organizationId: "org-a", isSuperAdmin: false };

describe("createUser memberships", () => {
  it("super-admin crée un utilisateur multi-organisations avec rôle par organisation", async () => {
    const d = deps();
    await createUser(d, SUPER, {
      email: "new@example.com",
      password: "Password123!",
      role: "lecteur",
      memberships: [
        { organizationId: "org-a", role: "admin" },
        { organizationId: "org-b", role: "lecteur" },
      ],
    });
    expect(d.users.createWithMemberships).toHaveBeenCalledWith(
      expect.objectContaining({ role: "admin" }),
      [
        { organizationId: "org-a", role: "admin" },
        { organizationId: "org-b", role: "lecteur" },
      ],
    );
  });
  it("admin organisation est forcé sur son organisation active", async () => {
    const d = deps();
    await createUser(d, ADMIN, {
      email: "new@example.com",
      password: "Password123!",
      role: "lecteur",
      memberships: [
        { organizationId: "org-a", role: "lecteur" },
        { organizationId: "org-b", role: "admin" },
      ],
    });
    expect(d.users.createWithMemberships).toHaveBeenCalledWith(expect.anything(), [
      { organizationId: "org-a", role: "lecteur" },
    ]);
  });
});

describe("updateUser memberships", () => {
  it("super-admin modifie organisations, rôles et statut", async () => {
    const d = deps();
    d.users.findById = async () => ({ ...makeUser(), passwordHash: "hash" });
    await updateUser(d, SUPER, "u1", {
      actif: false,
      password: "Password123!",
      memberships: [{ organizationId: "org-b", role: "admin" }],
    });
    expect(d.users.updateWithMemberships).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ actif: false }),
      [{ organizationId: "org-b", role: "admin" }],
    );
  });
});
