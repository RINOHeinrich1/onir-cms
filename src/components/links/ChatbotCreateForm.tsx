"use client";

import type { FormEvent } from "react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConnaissanceConflict } from "@/components/links/connaissance-conflict-types";
import { HelpHint } from "@/components/ui/HelpHint";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import { UiSelect } from "@/components/ui/UiSelect";
import type { AiLinkTarget, AiLinkUsage } from "@/domain/entities/ai-usage";
import {
  type ChatLinkSources,
  type ChatLinkSurface,
  type ChatLinkType,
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
  type ConnaissanceConflictAction,
  ConnaissanceConflictModal,
} from "./ConnaissanceConflictModal";
import {
  type ChatbotConfigDraft,
  chatbotConfigPayload,
  guidedPromptFromDraft,
  searchToolDraftViolations,
  withUnifiedDataSources,
} from "./chatbot-config-draft";
import {
  type ChatbotDataDraft,
  type ConnaissanceConflictResolution,
  chatbotDataDraftCount,
  checkConnaissanceConflicts,
  knowledgeDraftItems,
  submitChatbotDataDraft,
} from "./chatbot-data-draft";
import {
  type ChatbotDraftState,
  chatbotDraftSaveAction,
  chatbotDraftStateSignature,
  defaultChatbotDraftState,
  hydrateChatbotDraftState,
  isChatbotDraftStateMeaningful,
  serializeChatbotDraftState,
} from "./chatbot-draft-state";
import { hasDraftInformationSource } from "./chatbot-source-draft";
import { type ChannelDrafts, channelApiPayload, LinkChannelsFields } from "./LinkChannelsFields";
import { type LinkQuotaDraft, LinkQuotaFields } from "./LinkQuotaFields";
import {
  projectCreationStepDetails,
  projectCreationStepIndices,
  requiresInformationSource,
} from "./project-creation-flow";
import {
  type ProjectOrientation,
  parseProjectOrientation,
  projectOrientationDetails,
} from "./project-orientation";
import type {
  AiProviderOption,
  AppUserOption,
  ConfidentialiteOption,
  CreatedLink,
  VisualTemplateOption,
} from "./types";
import { UserStateField } from "./UserStateField";
import {
  defaultStarterSelection,
  parseVisualTemplateSelection,
  selectedTemplateVersion,
  templateVersionSupportsAi,
  usecaseForOrientation,
  widgetDisplayForSelection,
} from "./visual-template-selection";

type ChatbotCreateFormProps = {
  appUsers: AppUserOption[];
  confidentialites: ConfidentialiteOption[];
  visualTemplates: VisualTemplateOption[];
  aiProviders: AiProviderOption[];
  canAssignAi: boolean;
  /** État sérialisé d'un brouillon existant à reprendre (null = création). */
  initialDraft?: Record<string, unknown> | null;
  initialOrientation?: ProjectOrientation | null;
  /** Identifiant du brouillon repris (null pour une création). */
  draftId?: string | null;
  onCreated: (created: CreatedLink) => void;
  onCancel: () => void;
};

/** Création d'un chatbot en 7 étapes, dont deux conditionnées par l'opération. */
export function ChatbotCreateForm({
  appUsers,
  confidentialites,
  visualTemplates,
  aiProviders,
  canAssignAi,
  initialDraft = null,
  initialOrientation = null,
  draftId = null,
  onCreated,
  onCancel,
}: ChatbotCreateFormProps) {
  const creationOrientation =
    initialDraft === null
      ? initialOrientation
      : (parseProjectOrientation(initialDraft.projectOrientation) ?? initialOrientation);
  const fallbackState = useMemo(() => {
    const state = defaultChatbotDraftState(confidentialites[0]?.id ?? "", creationOrientation);
    const starter = defaultStarterSelection(
      visualTemplates,
      usecaseForOrientation(creationOrientation),
    );
    if (starter !== null) {
      state.channels.page = {
        ...state.channels.page,
        visualTemplate: starter.visualTemplate,
        params: starter.params,
      };
    }
    return state;
  }, [confidentialites, visualTemplates, creationOrientation]);
  const initial = useMemo(
    () =>
      initialDraft === null ? fallbackState : hydrateChatbotDraftState(initialDraft, fallbackState),
    [initialDraft, fallbackState],
  );
  const resumed = initialDraft !== null;
  const [projectOrientation] = useState(initial.projectOrientation);
  const orientation = projectOrientationDetails(projectOrientation);
  const oriented = orientation !== null;
  const contentFirst =
    projectOrientation === "website" || projectOrientation === "business-monitoring";
  const sectionUsecase = usecaseForOrientation(projectOrientation);
  const initialAiAvailable =
    projectOrientation !== "website" ||
    templateVersionSupportsAi(
      selectedTemplateVersion(visualTemplates, initial.channels.page.visualTemplate),
    );
  const initialEffectiveAiEnabled = initial.aiEnabled && initialAiAvailable;
  const [step, setStep] = useState(() => {
    const indices = projectCreationStepIndices(projectOrientation, initial.config.mission, {
      enabled: initialEffectiveAiEnabled,
      supported: initialAiAvailable,
    });
    return indices.includes(initial.step) ? initial.step : (indices[0] ?? 0);
  });
  const [visitedSteps, setVisitedSteps] = useState<number[]>(() =>
    initialDraft === null ? [step] : [0, 1, 2, 3, 4, 5],
  );
  const [stepError, setStepError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useToastOnMessage(error);
  const [pending, setPending] = useState(false);
  const [connaissanceConflicts, setConnaissanceConflicts] = useState<ConnaissanceConflict[] | null>(
    null,
  );
  const [config, setConfig] = useState<ChatbotConfigDraft>(initial.config);
  const [type, setType] = useState<ChatLinkType>(initial.type);
  const [channels, setChannels] = useState<ChannelDrafts>(initial.channels);
  const [aiEnabled, setAiEnabled] = useState(initial.aiEnabled);
  const [activeChannel, setActiveChannel] = useState<ChatLinkSurface>(initial.activeChannel);
  const [appUserId, setAppUserId] = useState(initial.appUserId);
  const [label, setLabel] = useState(initial.label);
  const [expiresAt, setExpiresAt] = useState(initial.expiresAt);
  const [sources] = useState<ChatLinkSources>(initial.sources);
  const [userStateEnabled, setUserStateEnabled] = useState(initial.userStateEnabled);
  const [registrationRequiresApproval, setRegistrationRequiresApproval] = useState(
    initial.registrationRequiresApproval,
  );
  const [registrationTwoFactorRequired, setRegistrationTwoFactorRequired] = useState(
    initial.registrationTwoFactorRequired,
  );
  const [profileModelId, setProfileModelId] = useState(initial.profileModelId);
  const [quota, setQuota] = useState<LinkQuotaDraft>(initial.quota);
  const [dataDraft, setDataDraft] = useState<ChatbotDataDraft>(initial.dataDraft);
  const [ai] = useState<LinkAiValue>(initial.ai);
  const [aiUsage, setAiUsage] = useState<Partial<Record<AiLinkUsage, AiLinkTarget>>>(
    initial.aiUsage,
  );
  const [savingDraft, setSavingDraft] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  useToastOnMessage(stepError);
  useToastOnMessage(saveError);
  const widgetDisplay = widgetDisplayForSelection(visualTemplates, channels.widget.visualTemplate);
  const selectedAppUser = useMemo(
    () => appUsers.find((appUser) => appUser.id === appUserId) ?? null,
    [appUsers, appUserId],
  );
  const enabledChannels = (["page", "widget"] as const).filter(
    (channel) => channels[channel].enabled,
  );
  const publicLink = isPublicChatLink(channels);
  const guidedPrompt = guidedPromptFromDraft(config);
  const pendingDataCount = chatbotDataDraftCount(dataDraft);
  const selectedVersion = selectedTemplateVersion(visualTemplates, channels.page.visualTemplate);
  const templateSupportsAi = templateVersionSupportsAi(selectedVersion);
  const aiFeatureAvailable = projectOrientation !== "website" || templateSupportsAi;
  const effectiveAiEnabled = aiEnabled && aiFeatureAvailable;

  useEffect(() => {
    if (projectOrientation === "website" && aiEnabled && !aiFeatureAvailable) {
      setAiEnabled(false);
    }
  }, [aiEnabled, aiFeatureAvailable, projectOrientation]);

  const draftState = useMemo<ChatbotDraftState>(
    () => ({
      step,
      projectOrientation,
      aiEnabled: effectiveAiEnabled,
      type,
      appUserId,
      label,
      expiresAt,
      config,
      channels,
      activeChannel,
      sources,
      userStateEnabled,
      registrationRequiresApproval,
      registrationTwoFactorRequired,
      profileModelId,
      quota,
      ai,
      aiUsage,
      dataDraft,
    }),
    [
      step,
      projectOrientation,
      effectiveAiEnabled,
      type,
      appUserId,
      label,
      expiresAt,
      config,
      channels,
      activeChannel,
      sources,
      userStateEnabled,
      registrationRequiresApproval,
      registrationTwoFactorRequired,
      profileModelId,
      quota,
      dataDraft,
      aiUsage,
      ai,
    ],
  );
  const draftSignature = useMemo(() => chatbotDraftStateSignature(draftState), [draftState]);
  const draftMeaningful = useMemo(() => isChatbotDraftStateMeaningful(draftState), [draftState]);

  const draftIdRef = useRef<string | null>(draftId);
  const savedSignatureRef = useRef<string | null>(null);
  const latestDraftRef = useRef({
    state: draftState,
    signature: draftSignature,
    meaningful: draftMeaningful,
  });
  latestDraftRef.current = {
    state: draftState,
    signature: draftSignature,
    meaningful: draftMeaningful,
  };
  const savingRef = useRef(false);
  const pendingSaveRef = useRef(false);
  const finalizedRef = useRef(false);
  const mountedRef = useRef(false);
  const initializedRef = useRef(false);
  const saveNowRef = useRef<() => Promise<void>>(async () => undefined);

  const saveDraftNow = useCallback(async (): Promise<void> => {
    if (finalizedRef.current) return;
    const latest = latestDraftRef.current;
    const action = chatbotDraftSaveAction({
      draftId: draftIdRef.current,
      savedSignature: savedSignatureRef.current,
      currentSignature: latest.signature,
      meaningful: latest.meaningful,
    });
    if (action === "none") return;
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return;
    }
    savingRef.current = true;
    if (mountedRef.current) setSavingDraft(true);
    try {
      const body = JSON.stringify({
        label: latest.state.label,
        state: serializeChatbotDraftState(latest.state),
      });
      // `keepalive` permet à la sauvegarde de survivre à un rechargement de
      // page, dans la limite du quota navigateur (~64 Kio).
      const keepalive = body.length < 60_000;
      const response =
        action === "create"
          ? await fetch("/api/chatbot-drafts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body,
              keepalive,
            })
          : await fetch(`/api/chatbot-drafts/${draftIdRef.current}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body,
              keepalive,
            });
      const json = (await response.json().catch(() => null)) as {
        draft?: { id?: unknown };
        error?: string;
      } | null;
      if (!response.ok) {
        if (mountedRef.current) {
          setSaveError(json?.error ?? "Sauvegarde du brouillon impossible.");
        }
        return;
      }
      if (action === "create") {
        const createdId = json?.draft?.id;
        if (typeof createdId !== "string" || createdId === "") {
          if (mountedRef.current) setSaveError("Réponse de sauvegarde invalide.");
          return;
        }
        draftIdRef.current = createdId;
      }
      savedSignatureRef.current = latest.signature;
      if (mountedRef.current) setSaveError(null);
    } catch {
      if (mountedRef.current) {
        setSaveError("Erreur réseau : le brouillon n'a pas pu être sauvegardé.");
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSavingDraft(false);
      if (pendingSaveRef.current) {
        pendingSaveRef.current = false;
        window.setTimeout(() => void saveNowRef.current(), 0);
      }
    }
  }, []);
  saveNowRef.current = saveDraftNow;

  useEffect(() => {
    mountedRef.current = true;
    if (!initializedRef.current) {
      initializedRef.current = true;
      savedSignatureRef.current = draftSignature;
      return;
    }
    const action = chatbotDraftSaveAction({
      draftId: draftIdRef.current,
      savedSignature: savedSignatureRef.current,
      currentSignature: draftSignature,
      meaningful: draftMeaningful,
    });
    if (action === "none") return;
    const timer = window.setTimeout(() => void saveNowRef.current(), 700);
    return () => window.clearTimeout(timer);
  }, [draftSignature, draftMeaningful]);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      void saveNowRef.current();
    };
  }, []);

  useEffect(() => {
    // Dernière chance avant un rechargement/fermeture d'onglet : on tente la
    // sauvegarde et, si elle n'a pas encore abouti, le navigateur avertit.
    const onPageHide = (): void => {
      void saveNowRef.current();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (finalizedRef.current) return;
      if (!latestDraftRef.current.meaningful) return;
      if (latestDraftRef.current.signature === savedSignatureRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);

  const validateStep = (index: number): string | null => {
    if (index === 0) {
      if (label.trim() === "") {
        return oriented
          ? "Le nom du projet est obligatoire."
          : "Le nom du chatbot est obligatoire.";
      }
      if (type === "specifique" && appUserId === "") {
        return "Choisissez l’utilisateur rattaché à l’assistant IA.";
      }
      if (config.behaviorMode === "expert" && config.systemPrompt.trim() === "") {
        return "Le prompt système est obligatoire en mode expert.";
      }
      return null;
    }
    if (index === 1) {
      if (config.mission !== "inform" && config.fiches.length === 0) {
        return "Sélectionnez au moins un modèle de fiches pour cette opération.";
      }
      if (
        config.collectionMode === "semi_heuristic" &&
        (config.mission === "inform" || config.fiches.length === 0)
      ) {
        return "La collecte semi-heuristique exige un modèle de fiches et une opération de collecte.";
      }
      return null;
    }
    if (index === 2) {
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
      if (
        requiresInformationSource(
          projectOrientation,
          config.mission,
          projectOrientation === "website" ? effectiveAiEnabled : true,
        ) &&
        !hasSource
      ) {
        return "Activez au moins une source d’information pour cette opération.";
      }
      return null;
    }
    if (index === 3 && effectiveAiEnabled && projectOrientation !== "website") {
      if (
        config.fallback.enabled &&
        config.fallback.questions.length === 0 &&
        !config.fallback.showCollectionForm
      ) {
        return "Ajoutez au moins une question de secours ou autorisez le modèle de fiches.";
      }
      return null;
    }
    if (index === 6 && effectiveAiEnabled) {
      if (
        config.fallback.enabled &&
        config.fallback.questions.length === 0 &&
        !config.fallback.showCollectionForm
      ) {
        return "Ajoutez au moins une question de secours ou autorisez le modèle de fiches.";
      }
      return null;
    }
    if (index === 4 && oriented) {
      if (channels.page.identificationMode === "registered" && profileModelId.trim() === "") {
        return "Choisissez un modèle de fiches de profil pour le mode Utilisateur inscrit.";
      }
      if (channels.widget.enabled && widgetDisplay === null) {
        return "Choisissez un modèle visuel compatible avec le widget ou désactivez le widget.";
      }
      for (const channel of Object.values(channels)) {
        if (channel.visualTemplate === "") continue;
        const selected = parseVisualTemplateSelection(channel.visualTemplate);
        const version = visualTemplates
          .find((item) => item.id === selected.id)
          ?.versions.find((item) => item.version === selected.version);
        if (version === undefined || version.disabled || version.healthStatus === "error") {
          return "Un modèle visuel sélectionné est indisponible. Choisissez une version disponible.";
        }
      }
    }
    return null;
  };

  const firstInvalidStep = (): { index: number; message: string } | null => {
    for (const index of projectCreationStepIndices(projectOrientation, config.mission, {
      enabled: effectiveAiEnabled,
      supported: aiFeatureAvailable,
    })) {
      const message = validateStep(index);
      if (message !== null) return { index, message };
    }
    return null;
  };

  const goToStep = (index: number): void => {
    setStep(index);
    setVisitedSteps((current) => (current.includes(index) ? current : [...current, index]));
    setStepError(null);
  };

  const goNext = (): void => {
    const message = validateStep(step);
    if (message !== null) {
      setStepError(message);
      return;
    }
    const next = stepIndices[stepPosition + 1];
    if (next !== undefined) goToStep(next);
  };

  const goBack = (): void => {
    const previous = stepIndices[stepPosition - 1];
    if (previous !== undefined) goToStep(previous);
  };

  const changeMission = (mission: ChatbotConfigDraft["mission"]): void => {
    setConfig((current) => ({
      ...current,
      mission,
      ...(mission === "inform" ? { collectionMode: "ai" } : {}),
    }));
    const indices = projectCreationStepIndices(projectOrientation, mission, {
      enabled: effectiveAiEnabled,
      supported: aiFeatureAvailable,
    });
    if (!indices.includes(step)) goToStep(indices[0] ?? 0);
  };

  /** Persiste l'état courant avant une action qui démonte le wizard. */
  const flushDraft = async (): Promise<void> => {
    await saveNowRef.current();
    for (let attempt = 0; attempt < 15 && savingRef.current; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await saveNowRef.current();
  };

  const cancelWizard = async (): Promise<void> => {
    await flushDraft();
    onCancel();
  };

  const createChatbot = async (conflictAction?: ConnaissanceConflictAction): Promise<void> => {
    const invalid = firstInvalidStep();
    if (invalid !== null) {
      goToStep(invalid.index);
      setStepError(invalid.message);
      return;
    }
    if (
      conflictAction === undefined &&
      knowledgeDraftItems(dataDraft).length > 0 &&
      config.mission !== "collect"
    ) {
      try {
        const found = await checkConnaissanceConflicts(knowledgeDraftItems(dataDraft));
        if (found.length > 0) {
          setConnaissanceConflicts(found);
          return;
        }
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Vérification des connaissances impossible",
        );
        return;
      }
    }
    setError(null);
    setStepError(null);
    setPending(true);
    try {
      // Le brouillon doit refléter le dernier état même si la création échoue.
      await flushDraft();
      const conflictIds =
        conflictAction === "update" && connaissanceConflicts !== null
          ? connaissanceConflicts.map((conflict) => conflict.existingId)
          : [];
      const baseConfigForCreate =
        conflictIds.length > 0 &&
        config.dataSources === undefined &&
        config.dataSelection.mode === "selected"
          ? {
              ...config,
              dataSelection: {
                ...config.dataSelection,
                connaissanceIds: [
                  ...new Set([...config.dataSelection.connaissanceIds, ...conflictIds]),
                ],
              },
            }
          : config;
      const selectedKnowledge = baseConfigForCreate.dataSources?.models.connaissances;
      const configForCreate =
        conflictIds.length > 0 &&
        selectedKnowledge?.enabled &&
        selectedKnowledge.mode === "selected" &&
        baseConfigForCreate.dataSources !== undefined
          ? {
              ...baseConfigForCreate,
              dataSources: {
                models: {
                  ...baseConfigForCreate.dataSources.models,
                  connaissances: {
                    ...selectedKnowledge,
                    ficheIds: [...new Set([...selectedKnowledge.ficheIds, ...conflictIds])],
                  },
                },
              },
            }
          : baseConfigForCreate;
      const response = await fetch("/api/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: chatbotConfigPayload(configForCreate, { publicLink, sources }),
          type,
          ...(type === "specifique" ? { appUserId } : {}),
          ...(label.trim() === "" ? {} : { label: label.trim() }),
          ...(expiresAt === "" ? {} : { expiresAt }),
          sources,
          userStateEnabled,
          registrationRequiresApproval:
            channels.page.identificationMode === "registered" && registrationRequiresApproval,
          registrationTwoFactorRequired:
            channels.page.identificationMode === "registered" && registrationTwoFactorRequired,
          profileModelId:
            channels.page.identificationMode === "registered" && profileModelId !== ""
              ? profileModelId
              : null,
          maxFiches: quota.maxFiches === "" ? null : Number(quota.maxFiches),
          maxTokens: quota.maxTokens === "" ? null : Number(quota.maxTokens),
          tokenResetMode: quota.tokenResetMode,
          tokenResetDays:
            quota.tokenResetMode === "duration" && quota.tokenResetDays !== ""
              ? Number(quota.tokenResetDays)
              : null,
          projectOrientation: projectOrientation ?? null,
          aiEnabled: effectiveAiEnabled,
          aiProviderId: effectiveAiEnabled ? ai.aiProviderId : null,
          aiModel: effectiveAiEnabled ? ai.aiModel : null,
          channels: {
            page: channelApiPayload(channels.page),
            widget: channelApiPayload(channels.widget),
          },
        }),
      });
      const json = (await response.json()) as CreatedLink & { error?: string };
      if (!response.ok) {
        setError(json.error ?? "Création impossible");
        return;
      }
      let failures: string[] = [];
      let failedFicheIds: string[] = dataDraft.records.flatMap((item) =>
        item.ficheId ? [item.ficheId] : [],
      );
      const resolutions: ConnaissanceConflictResolution[] =
        conflictAction === undefined || connaissanceConflicts === null
          ? []
          : connaissanceConflicts.map((conflict) => ({
              titre: conflict.titre,
              existingId: conflict.existingId,
              existingChatLinkIds: conflict.existingChatLinkIds,
              action: conflictAction,
            }));
      if (pendingDataCount > 0 && config.mission !== "collect") {
        try {
          const result = await submitChatbotDataDraft(dataDraft, json.link.id, resolutions);
          failures = result.failures;
          failedFicheIds = result.failedFicheIds;
          if (result.created > 0) {
            toast.success(`${result.created} donnée(s) rattachée(s) au chatbot.`);
          }
          if (result.updated > 0) {
            toast.success(`${result.updated} connaissance(s) mise(s) à jour.`);
          }
          if (result.skipped.length > 0) {
            toast.info(
              `${result.skipped.length} connaissance(s) conservée(s) : les doublons n'ont pas été ajoutés.`,
            );
          }
        } catch {
          failures = ["Ajout des données impossible (erreur inattendue)."];
        }
      }
      // Le chatbot existe : le brouillon ne doit plus être proposé (pas de doublon).
      finalizedRef.current = true;
      const finalizedDraftId = draftIdRef.current;
      draftIdRef.current = null;
      if (finalizedDraftId !== null) {
        // Les fiches dont la finalisation a échoué ne sont pas nettoyées avec
        // le brouillon : le fichier importé reste récupérable.
        const keepFiches =
          failedFicheIds.length > 0
            ? `?keepFiches=${encodeURIComponent(failedFicheIds.join(","))}`
            : "";
        try {
          const deleted = await fetch(`/api/chatbot-drafts/${finalizedDraftId}${keepFiches}`, {
            method: "DELETE",
          });
          if (!deleted.ok) {
            toast.warning(
              "Chatbot créé, mais le brouillon n'a pas pu être supprimé. Supprimez-le depuis la liste.",
            );
          }
        } catch {
          toast.warning(
            "Chatbot créé, mais le brouillon n'a pas pu être supprimé. Supprimez-le depuis la liste.",
          );
        }
      }
      if (json.knowledge !== undefined) {
        if (json.knowledge.created > 0) {
          toast.success(`${json.knowledge.created} connaissance(s) rattachée(s) au chatbot.`);
        }
        if (json.knowledge.skipped.length > 0) {
          toast.warning(
            `Connaissances ignorées (doublons) : ${json.knowledge.skipped.slice(0, 3).join(" · ")}`,
          );
        }
      }
      toast.success(oriented ? "Projet créé." : "Chatbot créé.");
      setConnaissanceConflicts(null);
      if (effectiveAiEnabled && Object.keys(aiUsage).length > 0) {
        const aiResponse = await fetch(`/api/links/${json.link.id}/ai-usage`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(aiUsage),
        });
        if (!aiResponse.ok) {
          toast.warning("Chatbot créé, mais les moteurs IA n'ont pas pu être enregistrés.");
        }
      }
      onCreated(json);
      if (failures.length > 0) {
        const detail = failures.slice(0, 3).join(" · ");
        const more = failures.length > 3 ? ` (+${failures.length - 3})` : "";
        toast.warning(
          `Chatbot créé, mais ${failures.length} ajout(s) de données ont échoué : ${detail}${more}`,
        );
      }
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setPending(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    // La création est déclenchée uniquement par le bouton final : un clic sur
    // « Suivant » ne doit jamais pouvoir soumettre le formulaire pendant la
    // transition d'étape.
    event.preventDefault();
  };

  const changeType = (next: ChatLinkType): void => {
    setType(next);
    setChannels((current) => ({
      ...current,
      page: {
        ...current.page,
        identificationMode: next === "specifique" ? "contact" : current.page.identificationMode,
      },
      widget: {
        ...current.widget,
        identificationMode: next === "standard" ? "anonymous" : current.widget.identificationMode,
      },
    }));
  };

  const canFinish = firstInvalidStep() === null;
  const stepIndices = projectCreationStepIndices(projectOrientation, config.mission, {
    enabled: effectiveAiEnabled,
    supported: aiFeatureAvailable,
  });
  const stepPosition = Math.max(0, stepIndices.indexOf(step));
  const stepDetails = projectCreationStepDetails(projectOrientation, step);

  const quotasSummary =
    quota.maxFiches === "" && quota.maxTokens === ""
      ? "Illimité"
      : [
          quota.maxFiches === "" ? "Fiches illimitées" : `${quota.maxFiches} fiche(s)`,
          quota.maxTokens === "" ? "Tokens illimités" : `${quota.maxTokens} token(s)`,
        ].join(" · ");

  const targetField = (
    <label className="field">
      Utilisateur cible
      <HelpHint label="Aide sur l’utilisateur cible">
        Aucun utilisateur : assistant IA standard. Un utilisateur : lien dédié à cet utilisateur,
        sans formulaire de contact.
      </HelpHint>
      <UiSelect
        value={type === "specifique" ? appUserId : ""}
        onChange={(event) => {
          const value = event.target.value;
          if (value === "") {
            changeType("standard");
            setAppUserId("");
          } else {
            changeType("specifique");
            setAppUserId(value);
          }
        }}
      >
        <option value="">Aucun utilisateur (standard)</option>
        {appUsers.map((appUser) => (
          <option key={appUser.id} value={appUser.id}>
            {appUser.nom} {appUser.prenom} ({appUser.email})
          </option>
        ))}
      </UiSelect>
    </label>
  );
  const assistantSettings = (
    <>
      <ChatbotMissionField value={config.mission} onChange={changeMission} />
      <ChatbotBehaviorFields value={config} onChange={setConfig} />
      <UserStateField value={userStateEnabled} onChange={setUserStateEnabled} />
    </>
  );
  const aiSettings = (
    <>
      <AiUsageOverridesField
        providers={aiProviders}
        value={aiUsage}
        onChange={setAiUsage}
        canAssign={canAssignAi}
      />
      <ChatbotFallbackFields
        value={config.fallback}
        onChange={(fallback) => setConfig((current) => ({ ...current, fallback }))}
      />
    </>
  );

  const quotaSettings = (
    <div className="chatbot-card">
      <div className="chatbot-card-head">
        <div>
          <h2>{oriented ? "Limites du projet" : "Limites du chatbot"}</h2>
          <p className="hint">Fiches, tokens et expiration du lien.</p>
        </div>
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
    </div>
  );
  return (
    <>
      <form className="chatbot-wizard chatbot-wizard-page" onSubmit={onSubmit} noValidate>
        <nav className="chatbot-wizard-stepper" aria-label="Étapes de création">
          {stepIndices.map((index, position) => {
            const entry = projectCreationStepDetails(projectOrientation, index);
            const current = index === step;
            const done = position < stepPosition;
            return (
              <button
                key={index}
                type="button"
                className={`chatbot-step${current ? " active" : ""}${done ? " done" : ""}`}
                aria-current={current ? "step" : undefined}
                disabled={
                  pending ||
                  (oriented ? !visitedSteps.includes(index) : index > Math.max(...visitedSteps))
                }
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
                {orientation === null ? null : `${orientation.label} · `}
                Étape {stepPosition + 1} sur {stepIndices.length}
              </p>
              <h1>{stepDetails.title}</h1>
              <p>{stepDetails.description}</p>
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
          {saveError !== null ? (
            <p className="alert error">
              Brouillon non sauvegardé : {saveError} Vos modifications restent dans cette fenêtre ;
              réessayez avant de fermer.
            </p>
          ) : null}
          {resumed ? (
            <p className="alert info">
              Reprise du brouillon : toutes les données enregistrées (configuration, canaux,
              sélection de données, connaissances, liens et photos) ont été restaurées.
            </p>
          ) : null}

          {step === 0 ? (
            <section className="chatbot-step-panel" aria-label={stepDetails.title}>
              {oriented ? null : (
                <div className="chatbot-step-head">
                  <h4>Cadrage</h4>
                  <p className="hint">
                    Identifiez le projet puis choisissez la façon de définir son comportement.
                  </p>
                </div>
              )}
              <div className="chatbot-card">
                <div className="chatbot-card-head">
                  <div>
                    <h2>Identité</h2>
                    <p className="hint">Les informations visibles par l’utilisateur et l’équipe.</p>
                  </div>
                  <span className="badge info">Obligatoire</span>
                </div>
                <div className="chatbot-step-grid">
                  <label className="field">
                    Nom du projet *
                    <input
                      type="text"
                      required
                      placeholder={orientation?.nameExample ?? "Ex. Salon IT, Stand, Campagne"}
                      maxLength={120}
                      value={label}
                      onChange={(event) => setLabel(event.target.value)}
                    />
                  </label>
                  {contentFirst ? null : targetField}
                </div>
              </div>
              {projectOrientation === "website" ? null : contentFirst ? (
                effectiveAiEnabled ? (
                  <details
                    className="chatbot-card project-advanced"
                    open={stepError !== null ? true : undefined}
                  >
                    <summary>Fonctions de l’assistant associé</summary>
                    <p className="hint">
                      Réglages conversationnels existants. Vous pouvez les conserver ou les
                      personnaliser.
                    </p>
                    {targetField}
                    {assistantSettings}
                  </details>
                ) : null
              ) : (
                assistantSettings
              )}
            </section>
          ) : null}

          {step === 1 ? (
            <section className="chatbot-step-panel" aria-label={stepDetails.title}>
              {oriented ? null : (
                <div className="chatbot-step-head">
                  <h4>Collecte</h4>
                  <p className="hint">
                    Choisissez le modèle de fiches que le chatbot remplira lorsque l’utilisateur
                    veut recueillir des informations.
                  </p>
                </div>
              )}
              <ChatbotFichePicker
                value={config.fiches}
                onChange={(fiches) => setConfig((current) => ({ ...current, fiches }))}
              />
              <ChatbotCollectionModeField value={config} onChange={setConfig} />
            </section>
          ) : null}

          {step === 2 ? (
            <section className="chatbot-step-panel" aria-label={stepDetails.title}>
              {oriented ? null : (
                <div className="chatbot-step-head">
                  <h4>Alimentation</h4>
                  <p className="hint">
                    Les sources que le chatbot consulte et les contenus qu’il peut utiliser.
                  </p>
                </div>
              )}
              {contentFirst ? (
                <p className="hint">
                  {projectOrientation === "website"
                    ? "Choisissez les sources et les contenus que l’assistant IA peut consulter. Les mappings du template se configurent dans les paramètres d’affichage après la création."
                    : "Les liaisons entre le modèle visuel et les fiches ou vues métier se configurent dans les paramètres d’affichage après la création."}
                </p>
              ) : null}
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
                  setConfig((current) => withUnifiedDataSources(current, dataSources))
                }
              />
            </section>
          ) : null}

          {step === 3 ? (
            <section className="chatbot-step-panel" aria-label={stepDetails.title}>
              {oriented ? null : (
                <div className="chatbot-step-head">
                  <h4>IA & secours</h4>
                  <p className="hint">
                    Choisissez les modèles IA et le comportement de secours si l’IA ne répond pas.
                  </p>
                </div>
              )}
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
                  {effectiveAiEnabled ? assistantSettings : null}
                </div>
              ) : contentFirst ? (
                <details
                  className="chatbot-card project-advanced"
                  open={stepError !== null ? true : undefined}
                >
                  <summary>Modèles IA et comportement de secours</summary>
                  <p className="hint">
                    Conservez les réglages de l’organisation si vous n’avez pas de besoin
                    particulier.
                  </p>
                  {assistantSettings}
                  {aiSettings}
                </details>
              ) : (
                aiSettings
              )}
            </section>
          ) : null}

          {step === 6 ? (
            <section className="chatbot-step-panel" aria-label={stepDetails.title}>
              <div className="chatbot-card">{aiSettings}</div>
            </section>
          ) : null}

          {step === 7 ? (
            <section className="chatbot-step-panel" aria-label={stepDetails.title}>
              {quotaSettings}
            </section>
          ) : null}

          {step === 4 ? (
            <section className="chatbot-step-panel" aria-label={stepDetails.title}>
              {oriented ? null : (
                <div className="chatbot-step-head">
                  <h4>Restrictions et quotas</h4>
                  <p className="hint">Définissez les limites d’usage et l’expiration du chatbot.</p>
                </div>
              )}
              {oriented ? (
                <div className="chatbot-card">
                  <LinkChannelsFields
                    value={channels}
                    onChange={setChannels}
                    active={activeChannel}
                    onActiveChange={setActiveChannel}
                    type={type}
                    visualTemplates={visualTemplates}
                    usecaseFilter={sectionUsecase}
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
                    compact
                  />
                  {contentFirst ? (
                    <p className="hint">
                      Choisissez un modèle adapté à votre besoin. Sans modèle adapté, le projet ne
                      devient pas automatiquement un site ou un tableau de bord.
                    </p>
                  ) : null}
                </div>
              ) : null}
              {oriented ? (
                projectOrientation === "website" ? null : (
                  <details className="chatbot-card project-advanced">
                    <summary>Limites d’usage et expiration</summary>
                    {quotaSettings}
                  </details>
                )
              ) : (
                quotaSettings
              )}
            </section>
          ) : null}

          {step === 5 ? (
            <section className="chatbot-step-panel" aria-label={stepDetails.title}>
              {oriented ? null : (
                <div className="chatbot-step-head">
                  <h4>Validation</h4>
                  <p className="hint">Vérifiez la configuration avant de créer le chatbot.</p>
                </div>
              )}
              {contentFirst ? (
                <p className="hint">
                  Après la création, vous pourrez relier vos fiches et vos vues métier au modèle
                  visuel dans les paramètres d’affichage. Le projet ne génère pas automatiquement
                  ces liaisons.
                </p>
              ) : null}
              <dl className="kv chatbot-summary">
                <dt>Utilisateur cible</dt>
                <dd>
                  {type === "specifique"
                    ? selectedAppUser === null
                      ? "— Utilisateur non sélectionné —"
                      : `${selectedAppUser.nom} ${selectedAppUser.prenom} (${selectedAppUser.email})`
                    : "Aucun utilisateur (standard)"}
                </dd>
                <dt>Comportement</dt>
                <dd>
                  {config.behaviorMode === "guided"
                    ? "Guidé (prompt généré)"
                    : "Expert (prompt libre)"}
                </dd>
                <dt>Collecte</dt>
                <dd>
                  {config.collectionMode === "semi_heuristic"
                    ? "Semi-heuristique (formulaire)"
                    : "Conversationnelle"}
                </dd>
                <dt>Fiches</dt>
                <dd>
                  {config.fiches.length === 0
                    ? "— Aucune —"
                    : config.fiches.map((fiche) => fiche.label || fiche.key).join(", ")}
                </dd>
                <dt>Sources</dt>
                <dd>
                  {config.mission === "collect"
                    ? "Désactivées par l’opération"
                    : oriented && config.dataSources !== undefined
                      ? Object.entries(config.dataSources.models)
                          .filter(([, source]) => source.enabled)
                          .map(([key]) => key)
                          .join(", ") || "Aucune source active"
                      : [
                          config.searchTool.enabled ? "Fiches existantes" : "",
                          sources.connaissances ? "Connaissances" : "",
                          sources.phototheque ? "Photos" : "",
                          sources.lien ? "Liens" : "",
                        ]
                          .filter((entry) => entry !== "")
                          .join(", ") || "Aucune source active"}
                </dd>
                <dt>Contenus ajoutés</dt>
                <dd>{pendingDataCount === 0 ? "Aucune" : `${pendingDataCount} fiche(s)`}</dd>
                <dt>Sources d’information</dt>
                <dd>
                  {config.dataSources === undefined
                    ? "Sélection historique"
                    : `${Object.values(config.dataSources.models).filter((source) => source.enabled).length} modèle(s) actif(s)`}
                </dd>
                <dt>Configuration IA</dt>
                <dd>
                  {Object.keys(aiUsage).length === 0
                    ? "Réglages par défaut de l’organisation"
                    : `${Object.keys(aiUsage).length} usage(s) personnalisé(s)`}
                </dd>
                <dt>Canaux</dt>
                <dd>
                  {enabledChannels.length === 0
                    ? "— Aucun —"
                    : enabledChannels
                        .map((channel) =>
                          channel === "page"
                            ? channels.page.identificationMode === "internal"
                              ? "Page interne"
                              : "Page publique"
                            : "Widget",
                        )
                        .join(", ")}
                </dd>
                {oriented
                  ? enabledChannels.map((channel) => {
                      const draft = channels[channel];
                      const selection = parseVisualTemplateSelection(draft.visualTemplate);
                      const name = visualTemplates.find((item) => item.id === selection.id)?.name;
                      const access =
                        type === "specifique"
                          ? "Utilisateur rattaché"
                          : {
                              anonymous: "Anonyme",
                              contact: "Nom et contact",
                              otp: "Code par email",
                              internal: "Interne ONIR-CMS",
                              registered: "Utilisateur inscrit",
                            }[draft.identificationMode];
                      return (
                        <Fragment key={channel}>
                          <dt>
                            {channel === "page"
                              ? "Page — modèle et accès"
                              : "Widget — modèle et accès"}
                          </dt>
                          <dd>
                            {name === undefined
                              ? "Affichage par défaut"
                              : `${name} (${selection.version})`}{" "}
                            · {access}
                            {draft.identificationMode === "registered"
                              ? ` · 2FA ${registrationTwoFactorRequired ? "obligatoire" : "optionnelle"} · validation admin ${registrationRequiresApproval ? "requise" : "non requise"}`
                              : ""}
                          </dd>
                        </Fragment>
                      );
                    })
                  : null}
                <dt>Secours</dt>
                <dd>
                  {config.fallback.enabled
                    ? `${config.fallback.questions.length} question(s)${config.fallback.showCollectionForm ? " · modèle de fiches" : ""}`
                    : "Désactivé"}
                </dd>
                <dt>Quotas</dt>
                <dd>{quotasSummary}</dd>
                <dt>Expiration</dt>
                <dd>{expiresAt === "" ? "Sans expiration" : expiresAt}</dd>
              </dl>
              <ul className="chatbot-checklist">
                <li className={type === "specifique" && appUserId === "" ? "warn" : "ok"}>
                  {type === "specifique"
                    ? "Utilisateur rattaché"
                    : "Type standard sans utilisateur"}
                </li>
                <li className="ok">
                  {config.fiches.length === 0
                    ? "Aucun modèle de fiches"
                    : `${config.fiches.length} fiche${config.fiches.length > 1 ? "s" : ""} de collecte`}
                </li>
                <li className="ok">
                  {config.dataSources !== undefined
                    ? `${Object.values(config.dataSources.models).filter((source) => source.enabled).length} modèle(s) actif(s)`
                    : config.dataSelection.mode === "all" && config.mediaSelection.mode === "all"
                      ? "Contenus globaux + ceux de ce chatbot"
                      : `${config.dataSelection.connaissanceIds.length} connaissance(s) · ${config.mediaSelection.mediaIds.length} média(s) sélectionné(s)`}
                  {pendingDataCount === 0
                    ? ""
                    : ` · ${pendingDataCount} contenu(s) ajouté(s) à ce chatbot`}
                </li>
                <li className={enabledChannels.length > 0 ? "ok" : "warn"}>
                  Au moins un canal de publication
                </li>
                <li className={channels.widget.enabled && widgetDisplay === null ? "warn" : "ok"}>
                  Template widget compatible
                </li>
                <li
                  className={
                    config.behaviorMode === "expert" && config.systemPrompt.trim() === ""
                      ? "warn"
                      : "ok"
                  }
                >
                  {config.behaviorMode === "expert"
                    ? "Prompt expert renseigné"
                    : "Prompt guidé généré"}
                </li>
              </ul>
              {config.behaviorMode === "guided" ? (
                <details className="prompt-preview-block">
                  <summary>Voir le prompt généré</summary>
                  <pre className="prompt-preview">{guidedPrompt === "" ? "—" : guidedPrompt}</pre>
                </details>
              ) : null}
            </section>
          ) : null}
        </div>

        <div className="chatbot-wizard-footer">
          <div>
            {stepPosition > 0 ? (
              <button type="button" className="btn ghost small" disabled={pending} onClick={goBack}>
                Retour
              </button>
            ) : (
              <button
                type="button"
                className="btn ghost small"
                disabled={pending}
                onClick={() => void cancelWizard()}
              >
                Annuler
              </button>
            )}
          </div>
          <div className="tools">
            <span className="hint chatbot-draft-save-status" aria-live="polite">
              {savingDraft
                ? "Sauvegarde du brouillon…"
                : saveError !== null
                  ? "Sauvegarde en échec"
                  : draftMeaningful
                    ? "Brouillon enregistré"
                    : ""}
            </span>
            <span className="hint chatbot-step-counter">
              Étape {stepPosition + 1} / {stepIndices.length}
            </span>
            {stepPosition < stepIndices.length - 1 ? (
              <button type="button" className="btn small" disabled={pending} onClick={goNext}>
                Suivant
              </button>
            ) : null}
            {(oriented ? stepPosition === stepIndices.length - 1 : canFinish) ? (
              <button
                type="button"
                className="btn small"
                disabled={pending}
                onClick={() => void createChatbot()}
              >
                {pending ? "Création…" : oriented ? "Créer le projet" : "Terminer"}
              </button>
            ) : null}
          </div>
        </div>
      </form>
      {connaissanceConflicts === null ? null : (
        <ConnaissanceConflictModal
          conflicts={connaissanceConflicts}
          onClose={() => setConnaissanceConflicts(null)}
          onResolve={(action) => {
            setConnaissanceConflicts(null);
            void createChatbot(action);
          }}
        />
      )}
    </>
  );
}
