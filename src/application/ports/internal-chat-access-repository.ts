import type { Role } from "@/domain/entities/user";

/** Membre nommément autorisé sur un assistant interne (ADR-0138). */
export type InternalChatAccessGrant = {
  userId: string;
  email: string;
  name: string | null;
  role: Role;
  actif: boolean;
  createdAt: string;
};

export interface InternalChatAccessRepository {
  isGranted(organizationId: string, linkId: string, userId: string): Promise<boolean>;
  list(organizationId: string, linkId: string): Promise<InternalChatAccessGrant[]>;
  replace(
    organizationId: string,
    linkId: string,
    userIds: string[],
    createdBy: string | null,
  ): Promise<void>;
}
