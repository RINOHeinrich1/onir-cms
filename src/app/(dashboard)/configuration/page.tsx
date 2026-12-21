import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { actorCan } from "@/application/actor";
import { listAiProviders } from "@/application/use-cases/ai/manage-ai-providers";
import { getExpirationAlertDays } from "@/application/use-cases/organizations/manage-organization-settings";
import { getWebImportSettings } from "@/application/use-cases/organizations/manage-web-import-settings";
import { AiProvidersPanel } from "@/components/ai/AiProvidersPanel";
import type { AiProviderDto } from "@/components/ai/types";
import { WebImportSettingsPanel } from "@/components/ai/WebImportSettingsPanel";
import { AppSecretsPanel } from "@/components/app-secrets/AppSecretsPanel";
import { ExpirationAlertSettings } from "@/components/configuration/ExpirationAlertSettings";
import { ensureAppSecretsLoaded, getAppSecret } from "@/infrastructure/config/app-secrets";
import { pgAiProviderRepository } from "@/infrastructure/db/ai-provider-repository";
import { pgOrganizationSettingsRepository } from "@/infrastructure/db/organization-settings-repository";
import { pgOrganizationWebImportSettingsRepository } from "@/infrastructure/db/organization-web-import-settings-repository";
import { getPool } from "@/infrastructure/db/pool";
import { getSessionContext } from "@/infrastructure/session/current-user";
import { legacyAiCredentials } from "@/lib/env";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Configuration",
};

type ConfigurationTab = "general" | "ia" | "secrets";

function selectedTab(
  requested: string | undefined,
  available: readonly ConfigurationTab[],
): ConfigurationTab {
  const normalized = requested;
  return available.includes(normalized as ConfigurationTab)
    ? (normalized as ConfigurationTab)
    : (available[0] ?? "general");
}

/** Configuration de l'organisation, IA et réglages techniques. */
export default async function ConfigurationPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const context = await getSessionContext();
  if (context === null) redirect("/login");

  const canManageAi = actorCan(context.actor, "ai:list");
  const canManageGeneral =
    context.actor.organizationId !== null && actorCan(context.actor, "organizations:update");
  if (!context.actor.isSuperAdmin && !canManageAi && !canManageGeneral) {
    redirect("/dashboard");
  }

  const params = await searchParams;
  const pool = getPool();

  let providers: AiProviderDto[] = [];
  let webImportSettings = null;
  let expirationAlertDays: number | null = null;
  if (canManageGeneral && context.actor.organizationId !== null) {
    expirationAlertDays = await getExpirationAlertDays(
      { settings: pgOrganizationSettingsRepository(pool) },
      context.actor.organizationId,
    );
  }
  let aiKeyReady = true;
  if (canManageAi) {
    providers = await listAiProviders({ providers: pgAiProviderRepository(pool) }, context.actor, {
      includeArchived: true,
    });
    await ensureAppSecretsLoaded();
    try {
      getAppSecret("AI_PROVIDER_KEY");
    } catch {
      aiKeyReady = false;
    }
    if (context.actor.organizationId !== null) {
      webImportSettings = await getWebImportSettings(
        { settings: pgOrganizationWebImportSettingsRepository(pool) },
        context.actor,
      );
    }
  }

  const availableTabs: ConfigurationTab[] = [
    ...(canManageGeneral ? (["general"] as const) : []),
    ...(canManageAi ? (["ia"] as const) : []),
    ...(context.actor.isSuperAdmin ? (["secrets"] as const) : []),
  ];
  const tab = selectedTab(params.tab, availableTabs);

  return (
    <section>
      <div className="page-head">
        <div>
          <span className="eyebrow">Administration</span>
          <h1 className="text-title">Configuration</h1>
        </div>
      </div>

      <div className="page-tabs channel-tabs" role="tablist" aria-label="Sections de configuration">
        {canManageGeneral ? (
          <a
            className="channel-tab"
            role="tab"
            aria-selected={tab === "general"}
            href="/configuration?tab=general"
          >
            Générale
          </a>
        ) : null}
        {canManageAi ? (
          <a
            className="channel-tab"
            role="tab"
            aria-selected={tab === "ia"}
            href="/configuration?tab=ia"
          >
            Intelligence artificielle
          </a>
        ) : null}
        {context.actor.isSuperAdmin ? (
          <a
            className="channel-tab"
            role="tab"
            aria-selected={tab === "secrets"}
            href="/configuration?tab=secrets"
          >
            Secrets applicatifs
          </a>
        ) : null}
      </div>

      {tab === "general" && canManageGeneral ? (
        <section>
          <div className="page-head" style={{ marginBottom: "1rem" }}>
            <div>
              <h2 className="text-title" style={{ fontSize: "1.35rem" }}>
                Générale
              </h2>
              <p className="hint">Réglages généraux de l’organisation active.</p>
            </div>
          </div>
          {expirationAlertDays !== null ? (
            <ExpirationAlertSettings
              initialDays={expirationAlertDays}
              organizationName={context.organization?.name ?? "l’organisation active"}
            />
          ) : null}
        </section>
      ) : null}

      {tab === "ia" ? (
        <section>
          {!aiKeyReady ? (
            <p className="alert error">
              La clé de chiffrement des fournisseurs IA n’est pas disponible. Un super-admin doit la
              configurer dans{" "}
              <a href="/configuration?tab=secrets">Configuration → Secrets applicatifs</a>. Le chat
              legacy continue de fonctionner.
            </p>
          ) : null}
          <div className="page-head" style={{ marginBottom: "1rem" }}>
            <div>
              <h2 className="text-title" style={{ fontSize: "1.35rem" }}>
                Intelligence artificielle
              </h2>
              <p className="hint">
                Fournisseurs OpenAI-compatible, modèles, clusters et défauts par usage.
              </p>
            </div>
            <a className="btn ghost small" href="/parametres/ia/test">
              Page de test
            </a>
          </div>
          <AiProvidersPanel
            initialProviders={providers}
            canManage={actorCan(context.actor, "ai:manage")}
            legacyAvailable={legacyAiCredentials() !== null}
            activeOrganizationId={context.actor.organizationId}
          />
          {webImportSettings === null ? null : (
            <WebImportSettingsPanel
              initial={webImportSettings}
              canManage={actorCan(context.actor, "ai:manage")}
            />
          )}
        </section>
      ) : null}

      {tab === "secrets" && context.actor.isSuperAdmin ? (
        <section>
          <div className="page-head" style={{ marginBottom: "1rem" }}>
            <div>
              <h2 className="text-title" style={{ fontSize: "1.35rem" }}>
                Secrets applicatifs
              </h2>
              <p className="hint">Clés de chiffrement et secrets techniques de la plateforme.</p>
            </div>
          </div>
          <AppSecretsPanel />
        </section>
      ) : null}
    </section>
  );
}
