import type { ConfidentialiteRepository } from "./confidentialite-repository";

/** Deliberately narrower than ChatLinkRepository.list: that method updates
 * expired token periods. The preview may only observe the profile occupancy. */
export type ProjectAccessPreviewReader = {
  privacy: Pick<ConfidentialiteRepository, "findByTitre">;
  isProfileModelAssigned(organizationId: string, modelId: string): Promise<boolean>;
};
