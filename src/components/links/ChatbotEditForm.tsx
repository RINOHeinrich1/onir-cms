"use client";

import { useEffect, useState } from "react";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import type { AiLinkTarget, AiLinkUsage } from "@/domain/entities/ai-usage";
import {
  type ChatLinkSources,
  channelsForLink,
  chatLinkQuota,
  isPublicChatLink,
} from "@/domain/entities/chat";
import type { LinkAiValue } from "./AiAssignmentField";
import { AiUsageOverridesField } from "./AiUsageOverridesField";
import { ChatbotBehaviorFields } from "./ChatbotBehaviorFields";
import { ChatbotCollectionModeField } from "./ChatbotCollectionModeField";
import { ChatbotDataStep } from "./ChatbotDataStep";
import { ChatbotFallbackFields } from "./ChatbotFallbackFields";
import { ChatbotFichePicker } from "./ChatbotFichePicker";
import { ChatbotMissionField } from "./ChatbotMissionField";
import {
  type ChatbotConfigDraft,
  chatbotConfigPayload,
  defaultChatbotConfigDraft,
  draftFromConfig,
  searchToolDraftViolations,
  withUnifiedDataSources,
} from "./chatbot-config-draft";
import {
  type ChatbotDataDraft,
  chatbotDataDraftCount,
  EMPTY_CHATBOT_DATA_DRAFT,
  submitChatbotDataDraft,
} from "./chatbot-data-draft";
import { hasDraftInformationSource } from "./chatbot-source-draft";
import {
  CHATBOT_STEPS,
  isChatbotStepVisible,
  nextChatbotStep,
  previousChatbotStep,
  visibleChatbotStepIndices,
} from "./chatbot-steps";
import { type ChannelDrafts, channelApiPayload, LinkChannelsFields } from "./LinkChannelsFields";
import { type LinkQuotaDraft, LinkQuotaFields } from "./LinkQuotaFields";
import { channelDraftsFromLink } from "./link-channel-drafts";
import { ProjectBusinessViewsPanel } from "./ProjectBusinessViewsPanel";
import {
  projectCreationStepDetails,
  projectCreationStepIndices,
  requiresInformationSource,
} from "./project-creation-flow";
import type { ProjectOrientation } from "./project-orientation";
import type {
  AiProviderOption,
  ChatLinkRow,
  ConfidentialiteOption,
  VisualTemplateOption,
} from "./types";
import { UserStateField } from "./UserStateField";
import {
  selectedTemplateVersion,
  templateVersionSupportsAi,
  usecaseForOrientation,
  widgetDisplayForSelection,
} from "./visual-template-selection";

/**
 * Modale d'édition globale d'un lien : libellé + expiration (US-LIENS-001).
 * Date vide = sans expiration ; mêmes règles que la création.
 */
export function ChatbotEditForm({
  link,
  visualTemplates,
  confidentialites,
  aiProviders,
  canAssignAi,
  onSaved,
  onCancel,
  initialStep = 0,
}: {
  link: ChatLinkRow;
  confidentialites: ConfidentialiteOption[];
  visualTemplates: VisualTemplateOption[];
  aiProviders: AiProviderOption[];
  canAssignAi: boolean;
  onSaved: (updated: ChatLinkRow) => void;
  onCancel: () => void;
  initialStep?: number;
}) {
  const projectOrientation = link.projectOrientation ?? null;
  const oriented = projectOrientation !== null;
  const initialChannels = channelDraftsFromLink(link);
  const initialQuota = chatLinkQuota(link);
  const [label, setLabel] = useState(link.label);
  const [expiresAt, setExpiresAt] = useState(
    link.expiresAt === null ? "" : link.expiresAt.slice(0, 10),
  );
  const [sources] = useState<ChatLinkSources>({ ...link.sources });
  const [userStateEnabled, setUserStateEnabled] = useState<boolean>(link.userStateEnabled);
  const [quota, setQuota] = useState<LinkQuotaDraft>({
    maxFiches: initialQuota.maxFiches === null ? "" : String(initialQuota.maxFiches),
    maxTokens: initialQuota.maxTokens === null ? "" : String(initialQuota.maxTokens),
    tokenResetMode: initialQuota.tokenResetMode,
    tokenResetDays: initialQuota.tokenResetDays === null ? "" : String(initialQuota.tokenResetDays),
  });
  const [resetting, setResetting] = useState(false);
  const [ai] = useState<LinkAiValue>({
    aiProviderId: link.aiProviderId,
    aiModel: link.aiModel,
  });
  const [aiUsage, setAiUsage] = useState<Partial<Record<AiLinkUsage, AiLinkTarget>>>({});
  const [config, setConfig] = useState<ChatbotConfigDraft | null>(() =>
    link.currentConfigId === null || link.currentConfigId === undefined
      ? defaultChatbotConfigDraft()
      : null,
  );
  const [dataDraft, setDataDraft] = useState<ChatbotDataDraft>(EMPTY_CHATBOT_DATA_DRAFT);
  const [editChannels, setEditChannels] = useState<ChannelDrafts>(initialChannels);
  const [activeChannel, setActiveChannel] = useState<"page" | "widget">("page");
  const [registrationRequiresApproval, setRegistrationRequiresApproval] = useState(
    link.registrationRequiresApproval === true,
  );
  const [registrationTwoFactorRequired, setRegistrationTwoFactorRequired] = useState(
    link.registrationTwoFactorRequired === true,
  );
  const [profileModelId, setProfileModelId] = useState(link.profileModelId ?? "");
  const [aiEnabled, setAiEnabled] = useState(link.aiEnabled !== false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useToastOnMessage(error);
  const [pending, setPending] = useState(false);
  const [step, setStep] = useState(initialStep);
  const [stepError, setStepError] = useState<string | null>(null);
  useToastOnMessage(stepError);
  const channels = channelsForLink(link);
  const publicLink = isPublicChatLink(channels);
  const selectedVersion = selectedTemplateVersion(
    visualTemplates,
    editChannels.page.visualTemplate,
  );
  const templateSupportsAi = templateVersionSupportsAi(selectedVersion);
  const aiFeatureAvailable = projectOrientation !== "website" || templateSupportsAi;
  const effectiveAiEnabled = aiEnabled && aiFeatureAvailable;
  useEffect(() => {
    if (projectOrientation === "website" && aiEnabled && !aiFeatureAvailable) {
      setAiEnabled(false);
    }
  }, [aiEnabled, aiFeatureAvailable, projectOrientation]);

  useEffect(() => {
    if (link.currentConfigId === null || link.currentConfigId === undefined) return;
    let cancelled = false;
    void fetch(`/api/links/${link.id}/config`)
      .then(async (response) =>
        response.ok ? ((await response.json()) as { config?: unknown }) : null,
      )
      .then((json) => {
        if (cancelled) return;
        if (json === null) {
          setConfig({ ...defaultChatbotConfigDraft(), dataSources: { models: {} } });
          return;
        }
        const draft = draftFromConfig(json.config);
        setConfig(draft ?? defaultChatbotConfigDraft());
      })
      .catch(() => {
        if (!cancelled) setConfig({ ...defaultChatbotConfigDraft(), dataSources: { models: {} } });
      });
    return () => {
      cancelled = true;
    };
  }, [link.id, link.currentConfigId]);

  const validateStep = (index: number): string | null => {
    if (index === 0) {
      if (label.trim() === "") {
        return "Le nom du chatbot est obligatoire.";
      }
      if (
        config !== null &&
        config.behaviorMode === "expert" &&
        config.systemPrompt.trim() === ""
      ) {
        return "Le prompt système est obligatoire en mode expert.";
      }
    }
    if (index === 1 && config !== null) {
      if (config.mission !== "inform" && config.fiches.length === 0) {
        return "Sélectionnez au moins un modèle de fiches pour cette opération.";
      }
      if (
        config.collectionMode === "semi_heuristic" &&
        (config.mission === "inform" || config.fiches.length === 0)
      ) {
        return "La collecte semi-heuristique exige un modèle de fiches et une opération de collecte.";
      }
    }
    if (index === 2 && config !== null) {
      if (
        requiresInformationSource(
          projectOrientation as ProjectOrientation | null,
          config.mission,
          projectOrientation === "website" ? effectiveAiEnabled : true,
        )
      ) {
        const violations =
          config.dataSources === undefined
            ? searchToolDraftViolations(config.searchTool, publicLink)
            : [];
        if (violations.length > 0) return violations.join(" · ");
        const hasSource = hasDraftInformationSource(
          config.dataSources,
          config.legacyInformationSources !== undefined
            ? config.legacyInformationSources.fiches.enabled ||
                config.legacyInformationSources.connaissances.enabled ||
                config.legacyInformationSources.medias.enabled
            : config.searchTool.enabled ||
                sources.connaissances ||
                sources.phototheque ||
                sources.lien,
        );
        if (!hasSource) return "Activez au moins une source d’information pour cette opération.";
      }
    }
    if (index === 4 && oriented) {
      if (editChannels.page.identificationMode === "registered" && profileModelId.trim() === "") {
        return "Choisissez un modèle de fiches de profil";
      }
      const widgetDisplay = widgetDisplayForSelection(
        visualTemplates,
        editChannels.widget.visualTemplate,
      );
      if (
        editChannels.widget.enabled &&
        (editChannels.widget.visualTemplate === "" || widgetDisplay === null)
      ) {
        return "Choisissez un modèle visuel compatible avec le widget";
      }
    }
    if (index === 3 && config !== null && projectOrientation !== "website") {
      if (
        config.fallback.enabled &&
        config.fallback.questions.length === 0 &&
        !config.fallback.showCollectionForm
      ) {
        return "Ajoutez au moins une question de secours ou autorisez le modèle de fiches.";
      }
    }
    if (index === 6 && config !== null && effectiveAiEnabled) {
      if (
        config.fallback.enabled &&
        config.fallback.questions.length === 0 &&
        !config.fallback.showCollectionForm
      ) {
        return "Ajoutez au moins une question de secours ou autorisez le modèle de fiches.";
      }
    }
    return null;
  };

  const goToStep = (index: number): void => {
    setStep(index);
    setStepError(null);
  };

  const goNext = (): void => {
    const message = validateStep(step);
    if (message !== null) {
      setStepError(message);
      return;
    }
    if (oriented) {
      const position = stepIndices.indexOf(step);
      const next = stepIndices[position + 1];
      if (next !== undefined) goToStep(next);
      return;
    }
    const next = nextChatbotStep(step, config?.mission ?? "hybrid");
    if (next !== undefined) goToStep(next);
  };

  const goBack = (): void => {
    if (oriented) {
      const position = stepIndices.indexOf(step);
      const previous = stepIndices[position - 1];
      if (previous === undefined) return;
      setStepError(null);
      setStep(previous);
      return;
    }
    const previous = previousChatbotStep(step, config?.mission ?? "hybrid");
    if (previous === undefined) return;
    setStepError(null);
    setStep(previous);
  };

  const changeMission = (mission: ChatbotConfigDraft["mission"]): void => {
    setConfig((current) =>
      current === null
        ? current
        : { ...current, mission, ...(mission === "inform" ? { collectionMode: "ai" } : {}) },
    );
    if (oriented) {
      const nextIndices = projectCreationStepIndices(
        projectOrientation as ProjectOrientation,
        mission,
        { enabled: effectiveAiEnabled, supported: aiFeatureAvailable },
      );
      if (!nextIndices.includes(step)) setStep(nextIndices[0] ?? 0);
      return;
    }
    if (!isChatbotStepVisible(step, mission)) {
      const next = nextChatbotStep(step, mission) ?? previousChatbotStep(step, mission) ?? 0;
      setStep(next);
    }
  };

  const save = async (force = false): Promise<void> => {
    setError(null);
    if (!force && stepIndices.indexOf(step) < stepIndices.length - 1) {
      goNext();
      return;
    }
    for (const index of stepIndices) {
      const message = validateStep(index);
      if (message !== null) {
        setStep(index);
        setStepError(message);
        return;
      }
    }
    if (
      config !== null &&
      config.dataSources === undefined &&
      (!oriented ||
        requiresInformationSource(
          projectOrientation as ProjectOrientation | null,
          config.mission,
          projectOrientation === "website" ? effectiveAiEnabled : true,
        ))
    ) {
      setStep(2);
      setStepError(
        "Cette configuration est historique : passez explicitement aux sources unifiées avant d'enregistrer.",
      );
      return;
    }
    setStepError(null);
    setPending(true);
    try {
      const response = await fetch(`/api/links/${link.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label,
          expiresAt,
          sources,
          userStateEnabled,
          maxFiches: quota.maxFiches === "" ? null : Number(quota.maxFiches),
          maxTokens: quota.maxTokens === "" ? null : Number(quota.maxTokens),
          tokenResetMode: quota.tokenResetMode,
          tokenResetDays:
            quota.tokenResetMode === "duration" && quota.tokenResetDays !== ""
              ? Number(quota.tokenResetDays)
              : null,
          aiProviderId: ai.aiProviderId,
          aiModel: ai.aiModel,
          ...(oriented
            ? {
                channels: {
                  page: channelApiPayload(editChannels.page),
                  widget: channelApiPayload(editChannels.widget),
                },
                registrationRequiresApproval:
                  editChannels.page.identificationMode === "registered" &&
                  registrationRequiresApproval,
                registrationTwoFactorRequired:
                  editChannels.page.identificationMode === "registered" &&
                  registrationTwoFactorRequired,
                profileModelId:
                  editChannels.page.identificationMode === "registered" && profileModelId !== ""
                    ? profileModelId
                    : null,
                aiEnabled: effectiveAiEnabled,
              }
            : {}),
          ...(config === null
            ? {}
            : { config: chatbotConfigPayload(config, { publicLink, sources }) }),
        }),
      });
      const json = (await response.json()) as { link?: ChatLinkRow; error?: string };
      if (!response.ok || json.link === undefined) {
        setError(json.error ?? "Modification impossible");
        return;
      }
      const aiResponse = await fetch(`/api/links/${link.id}/ai-usage`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(aiUsage),
      });
      if (!aiResponse.ok) {
        toast.warning("Chatbot mis à jour, mais les modèles IA n'ont pas pu être enregistrés.");
      }
      if (config?.mission !== "collect" && chatbotDataDraftCount(dataDraft) > 0) {
        try {
          const result = await submitChatbotDataDraft(dataDraft, link.id);
          if (result.created > 0) {
            toast.success(`${result.created} donnée(s) rattachée(s) au chatbot.`);
          }
          if (result.failures.length > 0) {
            toast.warning(`Certaines données n'ont pas pu être ajoutées : ${result.failures[0]}`);
          } else {
            setDataDraft(EMPTY_CHATBOT_DATA_DRAFT);
          }
        } catch {
          toast.warning("Chatbot mis à jour, mais les données n'ont pas pu être ajoutées.");
        }
      }
      toast.success("Chatbot mis à jour.");
      onSaved(json.link);
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setPending(false);
    }
  };

  const resetTokens = async (): Promise<void> => {
    setResetting(true);
    setError(null);
    try {
      const response = await fetch(`/api/links/${link.id}/tokens/reset`, { method: "POST" });
      const json = (await response.json()) as { link?: ChatLinkRow; error?: string };
      if (!response.ok || json.link === undefined) {
        setError(json.error ?? "Réinitialisation impossible");
        return;
      }
      toast.success("Budget tokens réinitialisé.");
      onSaved(json.link);
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setResetting(false);
    }
  };

  const quotasSummary =
    quota.maxFiches === "" && quota.maxTokens === ""
      ? "Illimité"
      : [
          quota.maxFiches === "" ? "Fiches illimitées" : `${quota.maxFiches} fiche(s)`,
          quota.maxTokens === "" ? "Tokens illimités" : `${quota.maxTokens} token(s)`,
        ].join(" · ");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void save(false);
  };

  const missionForSteps =
    config?.mission ?? (projectOrientation === "website" ? "inform" : "hybrid");
  const stepIndices = oriented
    ? projectCreationStepIndices(projectOrientation as ProjectOrientation, missionForSteps, {
        enabled: effectiveAiEnabled,
        supported: aiFeatureAvailable,
      })
    : visibleChatbotStepIndices(missionForSteps);
  const stepPosition = Math.max(0, stepIndices.indexOf(step));
  const currentStepDetails = oriented
    ? projectCreationStepDetails(projectOrientation as ProjectOrientation, step)
    : CHATBOT_STEPS[step];
  const canFinish = stepIndices.every((index) => validateStep(index) === null);

  return (
    <form className="chatbot-wizard chatbot-wizard-page" onSubmit={onSubmit} noValidate>
      <nav className="chatbot-wizard-stepper" aria-label="Étapes de modification">
        {stepIndices.map((index, position) => {
          const entry = oriented
            ? projectCreationStepDetails(projectOrientation as ProjectOrientation, index)
            : CHATBOT_STEPS[index];
          if (entry === undefined) return null;
          return (
            <button
              key={entry.title}
              type="button"
              className={`chatbot-step${index === step ? " active" : ""}${position < stepPosition ? " done" : ""}`}
              aria-current={index === step ? "step" : undefined}
              disabled={pending}
              onClick={() => goToStep(index)}
            >
              <span className="chatbot-step-number">{position + 1}</span>
              <span className="chatbot-step-label">
                <span className="chatbot-step-title">{entry.title}</span>
                <span className="chatbot-step-short">{entry.sidebar}</span>
              </span>
            </button>
          );
        })}
      </nav>
      <div className="chatbot-wizard-body">
        <header className="chatbot-page-head">
          <div>
            <p className="chatbot-page-eyebrow">
              Étape {stepPosition + 1} sur {stepIndices.length}
            </p>
            <h1>{currentStepDetails?.title}</h1>
            <p>{currentStepDetails?.description}</p>
          </div>
          <div className="chatbot-page-progress">
            <span>{Math.round(((stepPosition + 1) / stepIndices.length) * 100)} %</span>
            <div>
              <span
                style={{
                  width: `${Math.round(((stepPosition + 1) / stepIndices.length) * 100)}%`,
                }}
              />
            </div>
          </div>
        </header>
        {stepError !== null ? <p className="alert error">{stepError}</p> : null}
        {error !== null ? <p className="alert error">{error}</p> : null}

        {step === 0 ? (
          <section className="chatbot-step-panel" aria-label={currentStepDetails?.title}>
            {projectOrientation === "website" ? null : (
              <div className="chatbot-step-head">
                <h4>Cadrage</h4>
                <p className="hint">Identité du chatbot, opération, comportement et catégorie.</p>
              </div>
            )}
            <div className="chatbot-card">
              {projectOrientation === "website" ? (
                <div className="chatbot-card-head">
                  <div>
                    <h2>Identité</h2>
                    <p className="hint">Les informations visibles par l’utilisateur et l’équipe.</p>
                  </div>
                  <span className="badge info">Obligatoire</span>
                </div>
              ) : (
                <p className="hint">
                  Utilisateur cible :{" "}
                  <span className="badge">
                    {link.type === "specifique"
                      ? "Utilisateur spécifique (lecture seule)"
                      : "Aucun utilisateur (standard)"}
                  </span>
                </p>
              )}
              <label className="field">
                {projectOrientation === "website" ? "Nom du site *" : "Libellé (optionnel)"}
                <input
                  type="text"
                  required={projectOrientation === "website"}
                  placeholder={
                    projectOrientation === "website"
                      ? "Ex. Site de mon entreprise"
                      : "Ex. Salon IT, Stand, Campagne"
                  }
                  maxLength={120}
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </label>
            </div>
            {config !== null && (!oriented || projectOrientation !== "website") ? (
              <>
                <ChatbotMissionField value={config.mission} onChange={changeMission} />
                <ChatbotBehaviorFields value={config} onChange={setConfig} />
              </>
            ) : null}
            {oriented && projectOrientation === "website" ? null : (
              <UserStateField value={userStateEnabled} onChange={setUserStateEnabled} />
            )}
          </section>
        ) : null}

        {step === 1 ? (
          <section className="chatbot-step-panel" aria-label={CHATBOT_STEPS[1].title}>
            <div className="chatbot-step-head">
              <h4>Collecte</h4>
              <p className="hint">
                Choisissez le modèle de fiches que le chatbot remplira lorsque le visiteur veut
                recueillir des informations.
              </p>
            </div>
            {config === null ? (
              <p className="hint">Chargement de la configuration…</p>
            ) : (
              <>
                <ChatbotFichePicker
                  value={config.fiches}
                  onChange={(fiches) =>
                    setConfig((current) => (current === null ? current : { ...current, fiches }))
                  }
                />
                <ChatbotCollectionModeField value={config} onChange={(next) => setConfig(next)} />
              </>
            )}
          </section>
        ) : null}

        {step === 2 ? (
          <section className="chatbot-step-panel" aria-label={CHATBOT_STEPS[2].title}>
            <div className="chatbot-step-head">
              <h4>Alimentation</h4>
              <p className="hint">
                Les sources que le chatbot consulte et les contenus qu’il peut utiliser.
              </p>
            </div>
            {config === null ? (
              <p className="hint">Chargement de la configuration…</p>
            ) : (
              <>
                <ChatbotDataStep
                  value={dataDraft}
                  onChange={setDataDraft}
                  selection={config.dataSelection}
                  mediaSelection={config.mediaSelection}
                  sources={sources}
                  dataSources={config.dataSources}
                  modelSources={config.modelSources}
                  legacyInformationSources={config.legacyInformationSources}
                  onDataSourcesChange={(dataSources) =>
                    setConfig((current) =>
                      current === null ? current : withUnifiedDataSources(current, dataSources),
                    )
                  }
                  chatLinkId={link.id}
                />
                <ProjectBusinessViewsPanel projectId={link.id} />
              </>
            )}
          </section>
        ) : null}

        {step === 3 ? (
          <section className="chatbot-step-panel" aria-label={currentStepDetails?.title}>
            {projectOrientation === "website" ? (
              <div className="chatbot-card">
                <ToggleSwitch
                  checked={effectiveAiEnabled}
                  onChange={setAiEnabled}
                  disabled={!aiFeatureAvailable}
                  label="Activer l’assistant IA"
                  description={
                    aiFeatureAvailable
                      ? "Désactivé par défaut. Activez l’assistant IA pour ce site, puis configurez-le ci-dessous."
                      : "Ce template ne prend pas en charge l’assistant IA ; aucune configuration IA n’est nécessaire."
                  }
                />
                {effectiveAiEnabled ? (
                  <>
                    {config !== null ? (
                      <>
                        <ChatbotMissionField value={config.mission} onChange={changeMission} />
                        <ChatbotBehaviorFields value={config} onChange={setConfig} />
                      </>
                    ) : null}
                    <UserStateField value={userStateEnabled} onChange={setUserStateEnabled} />
                  </>
                ) : null}
              </div>
            ) : (
              <>
                <div className="chatbot-step-head">
                  <h4>IA & secours</h4>
                  <p className="hint">
                    Choisissez les modèles IA et le comportement de secours si l’IA ne répond pas.
                  </p>
                </div>
                <AiUsageOverridesField
                  chatLinkId={link.id}
                  providers={aiProviders}
                  value={aiUsage}
                  onChange={setAiUsage}
                  canAssign={canAssignAi}
                />
                {config !== null ? (
                  <ChatbotFallbackFields
                    value={config.fallback}
                    onChange={(fallback) =>
                      setConfig((current) =>
                        current === null ? current : { ...current, fallback },
                      )
                    }
                  />
                ) : null}
              </>
            )}
          </section>
        ) : null}

        {step === 6 ? (
          <section className="chatbot-step-panel" aria-label={currentStepDetails?.title}>
            <AiUsageOverridesField
              chatLinkId={link.id}
              providers={aiProviders}
              value={aiUsage}
              onChange={setAiUsage}
              canAssign={canAssignAi}
            />
            {config !== null ? (
              <ChatbotFallbackFields
                value={config.fallback}
                onChange={(fallback) =>
                  setConfig((current) => (current === null ? current : { ...current, fallback }))
                }
              />
            ) : null}
          </section>
        ) : null}

        {step === 7 ? (
          <section className="chatbot-step-panel" aria-label={currentStepDetails?.title}>
            <LinkQuotaFields value={quota} onChange={setQuota} />
            <label className="field">
              Expiration (optionnel)
              <input
                type="date"
                value={expiresAt}
                onChange={(event) => setExpiresAt(event.target.value)}
              />
              <span className="hint">
                Vide = sans expiration. Le lien reste valide jusqu&apos;à la fin du jour choisi.
              </span>
            </label>
            <div className="quota-summary">
              <p className="hint">
                Consommé : {initialQuota.fichesGenerated} fiche(s)
                {initialQuota.maxFiches === null ? "" : ` / ${initialQuota.maxFiches}`} ·{" "}
                {initialQuota.tokensUsed} token(s)
                {initialQuota.maxTokens === null ? "" : ` / ${initialQuota.maxTokens}`}
              </p>
              <button
                type="button"
                className="btn ghost small"
                disabled={resetting}
                onClick={() => void resetTokens()}
              >
                {resetting ? "Réinitialisation…" : "Réinitialiser les tokens"}
              </button>
            </div>
          </section>
        ) : null}

        {step === 4 ? (
          oriented ? (
            <section className="chatbot-step-panel" aria-label={currentStepDetails?.title}>
              <div className="chatbot-step-head">
                <h4>Template, identification et confidentialité</h4>
                <p className="hint">
                  Choisissez le modèle visuel, le mode d’identification et la politique de
                  confidentialité du projet.
                </p>
              </div>
              <div className="chatbot-card">
                <LinkChannelsFields
                  value={editChannels}
                  onChange={setEditChannels}
                  active={activeChannel}
                  onActiveChange={setActiveChannel}
                  type={link.type}
                  compact
                  visualTemplates={visualTemplates}
                  usecaseFilter={usecaseForOrientation(projectOrientation as ProjectOrientation)}
                  aiEnabled={effectiveAiEnabled}
                  aiAvailable={aiFeatureAvailable}
                  confidentialites={confidentialites}
                  registrationRequiresApproval={registrationRequiresApproval}
                  registrationTwoFactorRequired={registrationTwoFactorRequired}
                  profileModelId={profileModelId}
                  onProfileModelChange={setProfileModelId}
                  onRegistrationSettingsChange={(settings) => {
                    setRegistrationRequiresApproval(settings.registrationRequiresApproval);
                    setRegistrationTwoFactorRequired(settings.registrationTwoFactorRequired);
                  }}
                />
              </div>
            </section>
          ) : (
            <section className="chatbot-step-panel" aria-label={CHATBOT_STEPS[4].title}>
              <div className="chatbot-step-head">
                <h4>Restrictions et quotas</h4>
                <p className="hint">Définissez les limites d’usage et l’expiration du chatbot.</p>
              </div>
              <LinkQuotaFields value={quota} onChange={setQuota} />
              <label className="field">
                Expiration (optionnel)
                <input
                  type="date"
                  value={expiresAt}
                  onChange={(event) => setExpiresAt(event.target.value)}
                />
                <span className="hint">
                  Vide = sans expiration. Le lien reste valide jusqu&apos;à la fin du jour choisi.
                </span>
              </label>
              <div className="quota-summary">
                <p className="hint">
                  Consommé : {initialQuota.fichesGenerated} fiche(s)
                  {initialQuota.maxFiches === null ? "" : ` / ${initialQuota.maxFiches}`} ·{" "}
                  {initialQuota.tokensUsed} token(s)
                  {initialQuota.maxTokens === null ? "" : ` / ${initialQuota.maxTokens}`}
                </p>
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={resetting}
                  onClick={() => void resetTokens()}
                >
                  {resetting ? "Réinitialisation…" : "Réinitialiser les tokens"}
                </button>
              </div>
            </section>
          )
        ) : null}

        {step === 5 ? (
          <section className="chatbot-step-panel" aria-label={CHATBOT_STEPS[5].title}>
            <div className="chatbot-step-head">
              <h4>Validation</h4>
              <p className="hint">Vérifiez le récapitulatif puis enregistrez les modifications.</p>
            </div>
            <dl className="kv chatbot-summary">
              <dt>Nom du chatbot</dt>
              <dd>{label.trim() === "" ? "—" : label}</dd>
              <dt>Comportement</dt>
              <dd>
                {config === null
                  ? "—"
                  : config.behaviorMode === "guided"
                    ? "Guidé (prompt généré)"
                    : "Expert (prompt libre)"}
              </dd>
              <dt>Collecte</dt>
              <dd>
                {config === null
                  ? "—"
                  : config.collectionMode === "semi_heuristic"
                    ? "Semi-heuristique (formulaire)"
                    : "Conversationnelle"}
              </dd>
              <dt>Fiches</dt>
              <dd>
                {config === null || config.fiches.length === 0
                  ? "— Aucune —"
                  : config.fiches.map((fiche) => fiche.label || fiche.key).join(", ")}
              </dd>
              <dt>Sources</dt>
              <dd>
                {config?.mission === "collect"
                  ? "Désactivées par l’opération"
                  : config?.dataSources !== undefined
                    ? Object.entries(config.dataSources.models)
                        .filter(([, source]) => source.enabled)
                        .map(([key]) => key)
                        .join(", ") || "Aucune source active"
                    : [
                        config?.searchTool.enabled ? "Fiches existantes" : "",
                        sources.connaissances ? "Connaissances" : "",
                        sources.phototheque ? "Photos" : "",
                        sources.lien ? "Liens" : "",
                      ]
                        .filter((value) => value !== "")
                        .join(", ") || "Aucune source active"}
              </dd>
              <dt>Canaux</dt>
              <dd>
                {(["page", "widget"] as const)
                  .filter((channel) => channels[channel].enabled)
                  .map((channel) => (channel === "page" ? "Page publique" : "Widget"))
                  .join(", ") || "— Aucun —"}
              </dd>
              <dt>Contenus ajoutés</dt>
              <dd>
                {chatbotDataDraftCount(dataDraft) === 0
                  ? "Aucune"
                  : `${chatbotDataDraftCount(dataDraft)} contenu(s) à rattacher`}
              </dd>
              <dt>Configuration IA</dt>
              <dd>
                {Object.keys(aiUsage).length === 0
                  ? "Réglages par défaut de l’organisation"
                  : `${Object.keys(aiUsage).length} usage(s) personnalisé(s)`}
              </dd>
              <dt>Secours</dt>
              <dd>
                {config === null || !config.fallback.enabled
                  ? "Désactivé"
                  : `${config.fallback.questions.length} question(s)${config.fallback.showCollectionForm ? " · modèle de fiches" : ""}`}
              </dd>
              <dt>Quotas</dt>
              <dd>{quotasSummary}</dd>
              <dt>Expiration</dt>
              <dd>{expiresAt === "" ? "Sans expiration" : expiresAt}</dd>
            </dl>
          </section>
        ) : null}
      </div>
      <div className="chatbot-wizard-footer">
        <div>
          {step > 0 ? (
            <button type="button" className="btn ghost small" disabled={pending} onClick={goBack}>
              Retour
            </button>
          ) : (
            <button type="button" className="btn ghost small" onClick={onCancel}>
              Annuler
            </button>
          )}
        </div>
        <div className="tools">
          <span className="hint chatbot-step-counter">
            Étape {stepPosition + 1} / {stepIndices.length}
          </span>
          {stepPosition < stepIndices.length - 1 ? (
            <button type="button" className="btn small" disabled={pending} onClick={goNext}>
              Suivant
            </button>
          ) : null}
          {canFinish ? (
            <button
              type="button"
              className="btn small"
              disabled={pending}
              onClick={() => void save(true)}
            >
              {pending ? "Enregistrement…" : "Terminer"}
            </button>
          ) : null}
        </div>
      </div>
    </form>
  );
}
