import { type Actor, actorCan } from "@/application/actor";
import type { ProjectAccessPreviewReader } from "@/application/ports/project-access-preview-reader";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import {
  privacyValue,
  validPrivacyLink,
} from "@/application/use-cases/chatbot-bundle/portable-privacy";
import { type Confidentialite, validateConfidentialite } from "@/domain/entities/confidentialite";
import type {
  ProjectPrivacyPreview,
  ProjectResolutionDiagnostic,
  ProjectSpec,
} from "@/domain/project-bundle/contracts";

type AddDiagnostic = (
  code: string,
  path: string,
  kind?: ProjectResolutionDiagnostic["kind"],
) => void;

export async function previewPrivacy(input: {
  spec: ProjectSpec;
  actor: Actor;
  organizationId: string;
  reader: ProjectAccessPreviewReader["privacy"];
  diagnostic: AddDiagnostic;
}) {
  const { spec, actor, organizationId, reader, diagnostic } = input;
  const result: ProjectPrivacyPreview[] = [];
  const observations: unknown[] = [];
  const targets = new Map<string, Confidentialite>();
  const titles = new Map<string, number>();
  for (const p of spec.dependencies.privacyPolicies) {
    const title = p.titre.trim().toLowerCase();
    titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  for (const [index, p] of spec.dependencies.privacyPolicies.entries()) {
    const path = `/spec/dependencies/privacyPolicies/${index}`;
    const add = (state: ProjectPrivacyPreview["state"]) => result.push({ ref: p.ref, state });
    const checked = validateConfidentialite(privacyValue(p));
    if (!checked.ok || !validPrivacyLink(checked.value.lien)) {
      diagnostic("privacy_invalid", path, "blocking");
      add("blocked");
      continue;
    }
    const value = checked.value;
    if ((titles.get(value.titre.toLowerCase()) ?? 0) > 1) {
      diagnostic("privacy_duplicate_title", path, "blocking");
      add("blocked");
      continue;
    }
    if (!value.actif && Object.values(spec.project.channels).some((c) => c.privacyRef === p.ref)) {
      diagnostic("privacy_inactive", path, "blocking");
      add("blocked");
      continue;
    }
    if (canonicalBundleJson(value) !== canonicalBundleJson(privacyValue(p)))
      diagnostic("privacy_normalization_review_required", path);
    // Relative URLs depend on the target installation. No fetching, rewriting or defaulting.
    if (value.lien.startsWith("/")) {
      diagnostic("privacy_local_link_confirmation_required", path);
      add("link_review");
      continue;
    }
    const existing = await reader.findByTitre(organizationId, value.titre);
    if (!existing) {
      observations.push({ index, absent: true });
      const canCreate = actorCan(actor, "confidentialites:create");
      diagnostic(
        canCreate ? "privacy_create_review_required" : "privacy_create_forbidden",
        path,
        canCreate ? "resolution_required" : "blocking",
      );
      add(canCreate ? "create_candidate" : "blocked");
      continue;
    }
    if (
      existing.organizationId !== organizationId ||
      existing.titre.toLowerCase() !== value.titre.toLowerCase()
    ) {
      diagnostic("privacy_target_unresolved", path, "blocking");
      add("blocked");
      continue;
    }
    const observed = privacyValue(existing);
    observations.push({ index, id: existing.id, updatedAt: existing.updatedAt, value: observed });
    if (canonicalBundleJson(observed) !== canonicalBundleJson(value)) {
      diagnostic("privacy_conflict", path, "blocking");
      add("collision");
      continue;
    }
    targets.set(p.ref, existing);
    diagnostic("privacy_reuse_confirmation_required", path);
    add("reuse_review");
  }
  return { privacy: result, observations, targets };
}
