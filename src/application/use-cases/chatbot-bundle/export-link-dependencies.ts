import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { AiProviderModelRepository } from "@/application/ports/ai-model-repository";
import type { ConfidentialiteRepository } from "@/application/ports/confidentialite-repository";
import type {
  VisualTemplateRepository,
  VisualTemplateVersion,
} from "@/application/ports/visual-template-repository";
import type { WebhookEndpointRepository } from "@/application/ports/webhook-endpoint-repository";
import { registeredBundleV1Issues } from "@/domain/chatbot-bundle/registered-v1";
import type { AiProvider } from "@/domain/entities/ai-provider";
import {
  type ChatLink,
  type ChatLinkSurface,
  channelsForLink,
  DEFAULT_CHAT_LINK_QUOTA,
} from "@/domain/entities/chat";
import { DEFAULT_TEMPLATE_IDENTIFICATION_MODES } from "@/domain/entities/visual-template";
import type { WebhookAuth, WebhookEndpoint, WebhookHeader } from "@/domain/entities/webhook";

import {
  type PresentationAssetReader,
  presentationAssetProjection,
  rejectKnownLocalResource,
} from "./export-presentation-assets";

import { RegisteredBundleV1Error } from "./registered-v1-error";

// B02.B1: internal projection of a trusted link read in the same snapshot as
// B02.A. Never accept an entity, repository result or these options from a
// request body without authentication and explicit option validation in B02.D.
export type TemplatePackageReader = {
  readVerified(
    organizationId: string,
    templateId: string,
    version: string,
  ): Promise<{
    sizeBytes: number;
    sha256: string;
    manifestSha256: string;
  }>;
};
type PortableTemplatePackage = {
  ref: string;
  kind: "template_package";
  fileName: string;
  mime: "application/zip";
  sizeBytes: number;
  sha256: string;
};
export type LinkDependencyReaders = {
  templates: Pick<VisualTemplateRepository, "findAssignedById" | "findVersionForOrganization">;
  privacy: Pick<ConfidentialiteRepository, "findById">;
  aiProviders: {
    findById(
      organizationId: string,
      id: string,
    ): Promise<Pick<AiProvider, "id" | "organizationId" | "preset" | "archivedAt"> | null>;
  };
  aiModels: Pick<AiProviderModelRepository, "findByModelId">;
  webhooks: Pick<WebhookEndpointRepository, "list">;
  presentationAssets?: PresentationAssetReader;
  templatePackages?: TemplatePackageReader;
};
export type LinkDependencyOptions = {
  includeAiPreference: boolean;
  includeWebhooks: boolean;
  /** Explicit opt-in to read and describe presentation files; never fiche files. */
  includeAssets?: boolean;
  includeTemplatePackages?: boolean;
};
type Diagnostic = { code: string; path: string; message: string };
type SecretSlot = { ref: string; label: string };
type PortableTemplate = {
  ref: string;
  publisherId: string;
  key: string;
  version: string;
  manifestSha256?: string;
  packageAssetRef?: string;
};
type PortablePrivacy = {
  ref: string;
  titre: string;
  texte: string;
  lien: string;
  actif: boolean;
};
function unavailable(): never {
  throw new ValidationError("Dépendance du chatbot absente ou non portable");
}

/** Project native webhook configuration, never auth values, delivery history,
 * or request payloads. All destinations and nonempty free-form HTTP values
 * are slots, even if legacy data marked them non-secret. No secret is needed
 * to export a slot. Import must resolve the actual values and revalidate.
 */
function portableWebhook(endpoint: WebhookEndpoint, ref: string, secrets: SecretSlot[]) {
  function slot(label: string): string {
    const secretRef = `secret-${secrets.length + 1}`;
    secrets.push({ ref: secretRef, label: `${ref} : ${label}` });
    return secretRef;
  }
  function auth(value: WebhookAuth) {
    switch (value.type) {
      case "none":
        return { type: value.type };
      case "bearer":
        return { type: value.type, tokenRef: slot("Jeton Bearer") };
      case "basic":
        return {
          type: value.type,
          usernameRef: slot("Utilisateur Basic"),
          passwordRef: slot("Mot de passe Basic"),
        };
      case "api_key_header":
        return { type: value.type, headerName: value.headerName, keyRef: slot("Clé API") };
      case "api_key_query":
        return { type: value.type, paramName: value.paramName, keyRef: slot("Clé API") };
      case "hmac":
        return { type: value.type, secretRef: slot("Secret HMAC") };
      case "oauth2_client_credentials":
        return {
          type: value.type,
          tokenUrlRef: slot("URL OAuth2"),
          clientIdRef: slot("Identifiant OAuth2"),
          clientSecretRef: slot("Secret OAuth2"),
          scope: value.scope,
        };
    }
  }
  function entries(values: WebhookHeader[], kind: string) {
    return values.map((entry, index) => {
      if (entry.secret || entry.value !== "") {
        return { name: entry.name, secret: true, secretRef: slot(`${kind} ${index + 1}`) };
      }
      return { name: entry.name, secret: false, value: "" };
    });
  }
  if (endpoint.bodyMode === "multipart" && endpoint.bodyTemplate.trim() !== "") unavailable();
  return {
    ref,
    ficheKey: endpoint.ficheKey,
    name: endpoint.name,
    description: endpoint.description,
    enabledRequested: endpoint.enabled,
    httpMethod: endpoint.httpMethod,
    urlRef: slot("Destination HTTP"),
    headers: entries(endpoint.headers, "En-tête"),
    queryParams: entries(endpoint.queryParams, "Paramètre URL"),
    bodyMode: endpoint.bodyMode,
    ...(endpoint.bodyTemplate === "" || endpoint.bodyMode === "multipart"
      ? { bodyTemplate: "" }
      : { bodyTemplateRef: slot("Corps HTTP") }),
    fieldMappings: endpoint.fieldMappings.map((m) => ({
      source: m.source,
      field: m.field,
      target: m.target,
      required: m.required,
      fileMode: m.fileMode,
    })),
    triggers: endpoint.triggers.map((t) => ({
      eventType: t.eventType,
      fieldKey: t.fieldKey,
      fieldKeys: t.fieldKeys ?? null,
    })),
    auth: auth(endpoint.auth),
    timeoutMs: endpoint.timeoutMs,
    maxAttempts: endpoint.maxAttempts,
    retryBackoffMs: endpoint.retryBackoffMs,
    followRedirects: endpoint.followRedirects,
    tlsVerify: endpoint.tlsVerify,
    allowInsecureHttp: endpoint.allowInsecureHttp,
    allowPrivateNetwork: endpoint.allowPrivateNetwork,
  };
}

export async function exportLinkDependencies(
  readers: LinkDependencyReaders,
  actor: Actor,
  link: ChatLink,
  options: LinkDependencyOptions,
  constraints: Readonly<{ allowRegistered?: boolean }> = {},
) {
  assertCan(actor, "links:export");
  assertCan(actor, "links:list");
  const organizationId = organizationOf(actor);
  if (link.organizationId !== organizationId) unavailable();
  if (
    typeof options.includeWebhooks !== "boolean" ||
    typeof options.includeAiPreference !== "boolean" ||
    (options.includeAssets !== undefined && typeof options.includeAssets !== "boolean") ||
    (options.includeTemplatePackages !== undefined &&
      typeof options.includeTemplatePackages !== "boolean")
  )
    unavailable();
  // The native administrative list uses webhooks:update, not only read.
  // Do not accidentally expose the admin configuration to a marketeur.
  if (options.includeWebhooks) {
    assertCan(actor, "webhooks:read");
    assertCan(actor, "webhooks:update");
  }
  if (options.includeAiPreference) assertCan(actor, "ai:read");
  if (options.includeAssets === true) assertCan(actor, "links:update");
  if (options.includeTemplatePackages === true) assertCan(actor, "visualtemplates:read");

  const templates = new Map<
    string,
    { portable: PortableTemplate; version: VisualTemplateVersion }
  >();
  const identities = new Set<string>();
  const packages: PortableTemplatePackage[] = [];
  const privacyPolicies = new Map<string, PortablePrivacy>();
  const secrets: SecretSlot[] = [];
  const warnings: Diagnostic[] = [];
  const omissions: Diagnostic[] = [];
  // Native IDs/versions are intentionally not returned with the portable data.
  // B02.B2 resolves effective bindings in the same trusted read snapshot.
  const channels = channelsForLink(link);
  // Disabled channels can be re-enabled later. Also reject stored account
  // policies on a different identification mode rather than losing them.
  if (
    constraints.allowRegistered !== true &&
    (registeredBundleV1Issues(channels).length > 0 ||
      link.identificationMode === "registered" ||
      link.registrationRequiresApproval === true ||
      link.registrationTwoFactorRequired === true ||
      link.profileModelId != null)
  )
    throw new RegisteredBundleV1Error();
  const assetProjection = presentationAssetProjection(
    organizationId,
    options.includeAssets === true ? readers.presentationAssets : undefined,
  );
  async function projectChannel(surface: ChatLinkSurface) {
    const channel = channels[surface];
    if (channel.channel !== surface) unavailable();
    let templateRef: string | null = null;
    let paramSchema: VisualTemplateVersion["manifest"]["params"] | undefined;
    if (channel.visualTemplateId !== null || channel.visualTemplateVersion !== null) {
      assertCan(actor, "visualtemplates:read");
      const id = channel.visualTemplateId;
      const number = channel.visualTemplateVersion;
      if (id === null || number === null) return unavailable();
      const key = JSON.stringify([id, number]);
      let entry = templates.get(key);
      if (entry === undefined) {
        const template = await readers.templates.findAssignedById(organizationId, id);
        if (
          template === null ||
          template.id !== id ||
          template.disabledAt !== null ||
          (template.ownerOrganizationId !== null && template.ownerOrganizationId !== organizationId)
        )
          return unavailable();
        const version = await readers.templates.findVersionForOrganization(
          organizationId,
          id,
          number,
        );
        if (
          version === null ||
          version.templateId !== id ||
          version.version !== number ||
          version.disabledAt !== null ||
          version.manifest.version !== number ||
          version.manifest.id !== template.key ||
          !version.manifest.publisher.id
        )
          return unavailable();
        const identity = JSON.stringify([
          version.manifest.publisher.id,
          version.manifest.id,
          number,
        ]);
        if (identities.has(identity)) return unavailable();
        identities.add(identity);
        entry = {
          portable: {
            ref: `template-${templates.size + 1}`,
            publisherId: version.manifest.publisher.id,
            key: version.manifest.id,
            version: number,
          },
          version,
        };
        if (options.includeTemplatePackages === true) {
          if (readers.templatePackages === undefined) return unavailable();
          const pkg = await readers.templatePackages.readVerified(organizationId, id, number);
          if (
            !Number.isSafeInteger(pkg.sizeBytes) ||
            pkg.sizeBytes <= 0 ||
            pkg.sizeBytes > 21 * 1024 * 1024 ||
            !/^[a-f0-9]{64}$/.test(pkg.sha256) ||
            !/^[a-f0-9]{64}$/.test(pkg.manifestSha256)
          )
            return unavailable();
          const ref = `asset-package-${packages.length + 1}`;
          packages.push({
            ref,
            kind: "template_package",
            fileName: `${ref}.onirtech-template`,
            mime: "application/zip",
            sizeBytes: pkg.sizeBytes,
            sha256: pkg.sha256,
          });
          entry.portable.packageAssetRef = ref;
          entry.portable.manifestSha256 = pkg.manifestSha256;
        }
        templates.set(key, entry);
      }
      const manifest = entry.version.manifest;
      if (
        channel.enabled &&
        ((surface === "widget" && manifest.ui.widget === undefined) ||
          !(manifest.identificationModes ?? DEFAULT_TEMPLATE_IDENTIFICATION_MODES).includes(
            channel.identificationMode,
          ))
      )
        return unavailable();
      templateRef = entry.portable.ref;
      paramSchema = manifest.params;
    }
    let privacyRef: string | null = null;
    if (channel.confidentialiteId !== null) {
      assertCan(actor, "confidentialites:read");
      const id = channel.confidentialiteId;
      let policy = privacyPolicies.get(id);
      if (policy === undefined) {
        const found = await readers.privacy.findById(organizationId, id);
        if (found === null || found.id !== id || found.organizationId !== organizationId)
          return unavailable();
        policy = {
          ref: `privacy-${privacyPolicies.size + 1}`,
          titre: found.titre,
          texte: found.texte,
          lien: found.lien,
          actif: found.actif,
        };
        privacyPolicies.set(id, policy);
      }
      privacyRef = policy.ref;
    }
    const params = await assetProjection.params(channel.visualTemplateParams, paramSchema);
    rejectKnownLocalResource(channel.visualTemplateConfig);
    return {
      enabled: channel.enabled,
      identificationMode: channel.identificationMode,
      templateRef,
      privacyRef,
      theme: channel.visualTemplateConfig,
      params,
      widgetConfig:
        channel.widgetConfig.position === undefined
          ? {}
          : { position: channel.widgetConfig.position },
    };
  }
  const page = await projectChannel("page");
  const widget = await projectChannel("widget");
  const assets = assetProjection.assets();
  if (assets.length > 0)
    warnings.push({
      code: "presentation_assets_required",
      path: "/dependencies/assets",
      message:
        "Fichiers de présentation à fournir lors de la résolution ; le JSON ne transporte pas les octets.",
    });
  const quota = link.quotas ?? DEFAULT_CHAT_LINK_QUOTA;
  async function projectAi() {
    if (link.aiProviderId === null && link.aiModel === null) return { mode: "inherit" as const };
    if (link.aiProviderId === null || link.aiModel === null) return unavailable();
    if (!options.includeAiPreference) {
      omissions.push({
        code: "ai_preference_omitted",
        path: "/chatbot/ai",
        message: "Préférence IA non incluse sur demande.",
      });
      return { mode: "inherit" as const };
    }
    const provider = await readers.aiProviders.findById(organizationId, link.aiProviderId);
    if (
      provider === null ||
      provider.id !== link.aiProviderId ||
      provider.organizationId !== organizationId ||
      provider.archivedAt !== null
    )
      return unavailable();
    const model = await readers.aiModels.findByModelId(organizationId, provider.id, link.aiModel);
    if (
      model === null ||
      model.organizationId !== organizationId ||
      model.providerId !== provider.id ||
      model.modelId !== link.aiModel ||
      !model.enabled
    )
      return unavailable();
    // No provider label, URL, credential, cluster or local ID is exported.
    return {
      mode: "preferred" as const,
      preset: provider.preset,
      model: model.modelId,
      required: false,
    };
  }
  const ai = await projectAi();
  const webhooks: ReturnType<typeof portableWebhook>[] = [];
  if (options.includeWebhooks) {
    const rows = await readers.webhooks.list(organizationId, { chatLinkId: link.id });
    const ids = new Set<string>();
    for (const row of rows) {
      if (row.organizationId !== organizationId || row.chatLinkId !== link.id) unavailable();
      if (row.deletedAt !== null) continue;
      if (ids.has(row.id) || webhooks.length >= 20) unavailable();
      ids.add(row.id);
      webhooks.push(portableWebhook(row, `webhook-${webhooks.length + 1}`, secrets));
    }
    if (webhooks.length > 0)
      warnings.push({
        code: "webhook_slots_required",
        path: "/webhooks",
        message:
          "Destinations et valeurs HTTP à renseigner séparément ; aucun webhook ne sera activé automatiquement.",
      });
  } else {
    // Do not query or disclose the existence/count of inaccessible endpoints.
    omissions.push({
      code: "webhooks_not_requested",
      path: "/webhooks",
      message: "Webhooks non demandés ; aucun inventaire effectué.",
    });
  }
  return {
    chatbot: {
      label: link.label,
      type: link.type,
      ...(link.type === "specifique" ? { appUserBinding: "required" as const } : {}),
      expiresAt: link.expiresAt,
      activationRequested: link.actif,
      userStateEnabled: link.userStateEnabled,
      quotas: {
        maxFiches: quota.maxFiches,
        maxTokens: quota.maxTokens,
        tokenResetMode: quota.tokenResetMode,
        tokenResetDays: quota.tokenResetDays,
      },
      ai,
      channels: { page, widget },
    },
    templates: [...templates.values()].map((entry) => entry.portable),
    privacyPolicies: [...privacyPolicies.values()],
    assets: [...assets, ...packages],
    secrets,
    webhooks,
    warnings,
    omissions,
  };
}
