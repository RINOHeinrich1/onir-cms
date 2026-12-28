import type { ProjectAiPreference, ProjectAiRoutePreview } from "@/domain/project-bundle/contracts";

/** No provider credentials, URLs, prompts, arbitrary target lookup, token
 * recorder, quota reset, downloader, or webhook executor in this reader. */
export type ProjectAiObservation = {
  exact: "none" | "one" | "multiple" | "not_requested";
  response: ProjectAiRoutePreview;
  assistant: ProjectAiRoutePreview;
  /** Internal observation fingerprint only, not a local assignment or receipt. */
  fingerprint: string;
  /** Trusted exact direct target, never returned by a public route. */
  directTarget?: { providerId: string; model: string };
  responseTarget?: { providerId: string; model: string };
};
export type ProjectOperationalPreviewReader = {
  capacity(
    organizationId: string,
  ): Promise<{ maxChatbots: number | null; chatbotsCount: number } | null>;
  checkStorageMinimum(organizationId: string, declaredNonPackageBytes: number): Promise<void>;
  storageUsage?(organizationId: string): Promise<{ max: string | null; used: string } | null>;
  observeAi(organizationId: string, preference: ProjectAiPreference): Promise<ProjectAiObservation>;
};
