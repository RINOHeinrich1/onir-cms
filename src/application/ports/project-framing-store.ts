import type { ProjectFramingResult } from "@/domain/project-bundle/brief-framing";

export type ProjectFramingStoreKey = Readonly<{
  organizationId: string;
  actorId: string;
  sessionId: string;
  requestHash: string;
}>;

export interface ProjectFramingStore {
  find(key: ProjectFramingStoreKey): Promise<ProjectFramingResult | null>;
  save(key: ProjectFramingStoreKey, result: ProjectFramingResult): Promise<ProjectFramingResult>;
}
