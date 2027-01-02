import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { linkListItems } from "@/application/use-cases/links/link-urls";
import {
  buildLinkContext,
  type LinkTemplateDependencies,
  loadTemplateSpec,
} from "@/application/use-cases/visual-templates/link-template";
import { AssistantWidget } from "@/components/assistant/AssistantWidget";
import { DisplayAssistantProvider } from "@/components/assistant/DisplayAssistantProvider";
import { ChatbotBuilderProvider } from "@/components/chatbot-builder/ChatbotBuilderProvider";
import { LinkDisplaySettings } from "@/components/links/LinkDisplaySettings";
import type { VisualTemplateOption } from "@/components/links/types";
import { TemplatePreviewEditor } from "@/components/templates/TemplatePreviewEditor";
import {
  type ChatLinkChannel,
  type ChatLinkSurface,
  channelsForLink,
  parseVisualTemplateParams,
} from "@/domain/entities/chat";
import { resolveTemplateSupportedUsecase } from "@/domain/entities/visual-template";
import { hashPreviewToken } from "@/domain/preview-token";
import { pgChatLinkRepository } from "@/infrastructure/db/chat-link-repository";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgPreviewSessionRepository } from "@/infrastructure/db/preview-session-repository";
import { tryTemplateDataDependencies } from "@/infrastructure/db/template-data-runtime";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { getSessionContext } from "@/infrastructure/session/current-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Paramètres d’affichage",
};

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function requestedSurface(value: string | string[] | undefined): ChatLinkSurface | null {
  return value === "page" || value === "widget" ? value : null;
}

function decodeParamsOverride(value: string): unknown {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(Buffer.from(normalized, "base64").toString("utf8"));
  } catch {
    return undefined;
  }
}

function decodeTemplateOverride(
  value: string | string[] | undefined,
): { id: string; version: string } | null {
  if (typeof value !== "string" || value === "") return null;
  const at = value.lastIndexOf("@");
  if (at <= 0 || at === value.length - 1) return null;
  return { id: value.slice(0, at), version: value.slice(at + 1) };
}

async function loadVisualTemplateOptions(
  organizationId: string,
  pool: ReturnType<typeof getPool>,
): Promise<VisualTemplateOption[]> {
  const repository = pgVisualTemplateRepository(pool);
  const templates = await repository.listForOrganization(organizationId);
  return Promise.all(
    templates.map(async (item) => ({
      id: item.id,
      key: item.key,
      name: item.name,
      description: item.description,
      versions: (await repository.listVersions(item.id)).map((version) => ({
        version: version.version,
        params: version.manifest.params,
        supportedUsecase: resolveTemplateSupportedUsecase(version.manifest),
        capabilities: version.manifest.capabilities,
        identificationModes: version.manifest.identificationModes ?? ["contact", "anonymous"],
        ...(version.manifest.editor === undefined ? {} : { editor: version.manifest.editor }),
        shadowDom: version.manifest.ui.shadowDom,
        widget: version.manifest.ui.widget?.display ?? null,
        disabled: version.disabledAt !== null,
        healthStatus: version.healthStatus,
      })),
    })),
  );
}

export default async function ApercuLinkPage({ params, searchParams }: PageProps) {
  const sessionContext = await getSessionContext();
  if (sessionContext === null) redirect("/login");
  if (!actorCan(sessionContext.actor, "links:list")) redirect("/dashboard");

  const { id } = await params;
  const query = await searchParams;
  const pool = getPool();
  const organizationId = sessionContext.actor.organizationId;
  if (organizationId === null) notFound();

  const repository = pgChatLinkRepository(pool);
  const rawLink = await repository.findById(organizationId, id);
  if (rawLink === null) notFound();
  const [link] = await linkListItems(repository, [rawLink]);
  if (link === undefined) notFound();
  const allLinks = await repository.list(organizationId);
  const linkOptions = allLinks.map((entry) => ({
    id: entry.id,
    label: entry.label,
    type: entry.type,
  }));

  const channels = channelsForLink(link);
  const visualTemplates = await loadVisualTemplateOptions(organizationId, pool);
  const canEdit = actorCan(sessionContext.actor, "links:update");
  const requested = requestedSurface(query.surface);
  const fallbackSurface: ChatLinkSurface = channels.page.enabled
    ? "page"
    : channels.widget.enabled
      ? "widget"
      : "page";

  if (query.embed !== "1") {
    const launcherSurface = requested ?? fallbackSurface;
    return (
      <DisplayAssistantProvider>
        <ChatbotBuilderProvider>
          <main className="display-studio-page">
            <LinkDisplaySettings
              link={link}
              linkOptions={linkOptions}
              visualTemplates={visualTemplates}
              canEdit={canEdit}
              initialSurface={launcherSurface}
            />
          </main>
          {canEdit ? <AssistantWidget /> : null}
        </ChatbotBuilderProvider>
      </DisplayAssistantProvider>
    );
  }

  const surface = requested ?? fallbackSurface;
  const baseChannel = channels[surface];
  const previewToken =
    typeof query.preview === "string" && query.preview !== "1" ? query.preview : null;
  const previewSession =
    previewToken === null
      ? null
      : await pgPreviewSessionRepository(pool).findByTokenHash(hashPreviewToken(previewToken));
  const sessionOverride =
    previewSession !== null &&
    previewSession.organizationId === organizationId &&
    previewSession.linkId === link.id &&
    previewSession.surface === surface &&
    previewSession.templateId !== null &&
    previewSession.templateVersion !== null
      ? previewSession
      : null;
  const templateOverride =
    sessionOverride === null
      ? decodeTemplateOverride(query.template)
      : { id: sessionOverride.templateId, version: sessionOverride.templateVersion };
  const selectedTemplate =
    templateOverride === null
      ? null
      : (visualTemplates.find(
          (item) =>
            item.id === templateOverride.id &&
            item.versions.some((version) => version.version === templateOverride.version),
        ) ?? null);
  const paramsOverride =
    sessionOverride !== null
      ? sessionOverride.params
      : typeof query.params === "string"
        ? decodeParamsOverride(query.params)
        : undefined;
  const channel: ChatLinkChannel =
    selectedTemplate === null
      ? baseChannel
      : {
          ...baseChannel,
          visualTemplateId: selectedTemplate.id,
          visualTemplateVersion: templateOverride?.version ?? null,
          visualTemplateParams:
            paramsOverride === undefined
              ? baseChannel.visualTemplateParams
              : parseVisualTemplateParams(paramsOverride),
        };

  const deps: LinkTemplateDependencies = {
    visualTemplates: pgVisualTemplateRepository(pool),
    configs: pgChatbotConfigRepository(pool),
  };
  const spec = await loadTemplateSpec(deps, link, surface, channel);
  const registeredPreview = surface === "page" && channel.identificationMode === "registered";
  if (!registeredPreview && spec?.dataContracts.some((contract) => contract.loading === "eager")) {
    const dataDeps = await tryTemplateDataDependencies(pool);
    if (dataDeps !== undefined) deps.data = dataDeps;
  }

  let consent: { texte: string; lien: string } | null = null;
  if (surface === "page" && channel.confidentialiteId !== null) {
    const policy = await pgConfidentialiteRepository(pool).findById(
      organizationId,
      channel.confidentialiteId,
    );
    if (policy?.actif === true) consent = { texte: policy.texte, lien: policy.lien };
  }

  const context =
    spec === null
      ? null
      : await buildLinkContext(deps, link, spec, {
          phase:
            surface === "widget" ||
            (registeredPreview &&
              (spec.mode === "iframe" || !spec.identificationModes?.includes("registered")))
              ? "chat"
              : registeredPreview
                ? "auth"
                : "identity",
          messages: [],
          consent: surface === "widget" ? null : consent,
          surface,
          channel,
        });

  return (
    <main
      className={
        surface === "widget"
          ? "display-preview-bare display-preview-bare--widget widget-page template-page"
          : "display-preview-bare display-preview-bare--page"
      }
    >
      {" "}
      {spec === null || context === null ? (
        <section className="card" style={{ maxWidth: "34rem", margin: "1.5rem auto" }}>
          <h2>Aucun template visuel rattaché</h2>
          <p className="hint">
            Ce lien utilise l’interface par défaut. Choisissez un template dans les paramètres
            d’affichage.
          </p>
        </section>
      ) : (
        <TemplatePreviewEditor
          token="apercu"
          template={spec}
          baseContext={
            registeredPreview
              ? {
                  ...context,
                  state: {
                    ...context.state,
                    account: { mode: "registered", authenticated: context.state.phase === "chat" },
                  },
                }
              : context
          }
          conversationId={null}
          initialMessages={[]}
          anonymous={surface === "widget" && link.type === "standard"}
          preview
          previewToken={previewToken}
          previewStorageKey={`onir-preview:${link.id}:${surface}${registeredPreview ? ":registered-m05" : ""}`}
        />
      )}
    </main>
  );
}
