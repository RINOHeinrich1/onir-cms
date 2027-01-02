"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RegisteredLogoutBoundary,
  RegisteredLogoutButton,
  useRegisteredLogout,
} from "@/components/chat/RegisteredLogoutBoundary";
import {
  RegisteredProfileButton,
  RegisteredProfileDialog,
} from "@/components/chat/RegisteredProfile";
import {
  RegisteredSecurityButton,
  RegisteredSecurityDialog,
} from "@/components/chat/RegisteredSecurity";
import { useToastOnMessage } from "@/components/ui/ToastProvider";
import {
  type AccountProfilePatch,
  type AccountProfileResult,
  parseAccountProfilePatch,
} from "@/domain/account-profile";
import type { DataInputValue } from "@/domain/data-contracts";
import { isUserState } from "@/domain/entities/user-state";
import type { TemplateCapability } from "@/domain/entities/visual-template";
import {
  parseTemplateAction,
  type TemplateAction,
  type TemplateAttachment,
  type TemplateAuthState,
  type TemplateContextPayload,
  type TemplateConversationPage,
  type TemplateConversationQuery,
  type TemplateGeneratedFiche,
  type TemplateMessage,
  type TemplateSpec,
} from "@/domain/template-contract";
import type { TemplateDataResult } from "@/domain/template-data";
import { requestAccountPassword } from "@/lib/account-password-client";
import {
  accountProfileError,
  previewAccountProfile,
  requestAccountProfile,
} from "@/lib/account-profile-client";
import { fetchChatWithIdempotentRetry } from "@/lib/idempotent-chat-fetch";
import {
  appAuthBaseUrl,
  isRegisteredAccountPage,
  publicAuthStep,
  registeredAccountState,
} from "@/lib/registered-account-logout";
import { mergeTemplateMessages } from "./template-message-sync";

type TemplateIdentity = {
  nom: string;
  email: string;
  contacts?: { type: string; valeur: string }[];
  consentement?: boolean;
};

type TemplateOtpChallenge = {
  challengeId: string;
  expiresAt: string;
  transport: "organization" | "platform";
};

type TemplateActions = {
  submitIdentity(data: TemplateIdentity): void;
  registerAppUser(data: {
    email: string;
    password: string;
    consentement?: boolean;
    nom?: string;
    prenom?: string;
    profileData?: Record<string, unknown>;
  }): Promise<{ step: string; challengeId?: string; expiresAt?: string; message?: string }>;
  loginAppUser(data: {
    email: string;
    password: string;
  }): Promise<{ step: string; challengeId?: string; expiresAt?: string; message?: string }>;
  verifyAuthOtp(data: { challengeId: string; code: string }): Promise<void>;
  resendAuthOtp(data: { challengeId: string }): Promise<void>;
  logoutAppUser(): Promise<void>;
  openAccountProfile(): void;
  openAccountSecurity(): void;
  loadAccountProfile(): Promise<AccountProfileResult>;
  updateAccountProfile(patch: AccountProfilePatch): Promise<AccountProfileResult>;
  requestOtp(data: { email: string; consentement?: boolean }): Promise<TemplateOtpChallenge>;
  verifyOtp(data: { challengeId: string; code: string }): Promise<void>;
  sendMessage(content: string, attachmentIds?: string[]): void;
  attachFile(fieldName: string, file: File): Promise<void>;
  removeAttachment(attachmentId: string): Promise<void>;
  acceptPrivacy(accepted: boolean): Promise<void>;
  finish(): void;
  selectFallback(questionId: string): void;
  openCollectionForm(payload?: { ficheKey?: string }): void;
  submitCollection(payload: {
    values: Record<string, unknown>;
    ficheKey?: string;
    ficheInstanceId?: string;
  }): Promise<void>;
  submitFiche(payload: {
    values: Record<string, unknown>;
    ficheKey?: string;
    ficheInstanceId?: string;
  }): Promise<{
    ok: boolean;
    ficheId?: string;
    ficheKey?: string;
    status?: string;
    errors?: Record<string, string> | string[];
  }>;
  request(capability: TemplateCapability): Promise<unknown>;
  loadConversations(options?: TemplateConversationQuery): Promise<TemplateConversationPage>;
  openConversation(conversationId: string): Promise<void>;
  startConversation(): Promise<void>;
  openMedia(url: string): void;
  resize(height: number): void;
  openWidget(options?: { width?: number; height?: number }): void;
  closeWidget(): void;
};

type TemplateDataApi = {
  load<T = unknown>(
    key: string,
    options?: { inputs?: Record<string, DataInputValue> },
  ): Promise<TemplateDataResult<T>>;
};

export type ApiChatMessage = {
  id: string;
  role: "user" | "assistant" | "operator";
  content: string;
  medias: TemplateMessage["medias"];
  blocks?: NonNullable<TemplateMessage["blocks"]>;
  sources?: NonNullable<TemplateMessage["sources"]>;
  sourceEnrichment?: NonNullable<TemplateMessage["sourceEnrichment"]>;
  attachments?: TemplateAttachment[];
  createdAt: string;
  authorName?: string | null;
};

type FallbackMenu = {
  intro: string;
  questions: { id: string; label: string }[];
  showCollectionForm: boolean;
};

type StoredPreviewState = {
  phase: "identity" | "otp" | "auth" | "chat";
  status: "en_cours" | "finalisee";
  messages: TemplateMessage[];
};

function readPreviewState(key: string | undefined): StoredPreviewState | null {
  if (key === undefined || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPreviewState>;
    if (
      (parsed.phase !== "identity" &&
        parsed.phase !== "otp" &&
        parsed.phase !== "auth" &&
        parsed.phase !== "chat") ||
      (parsed.status !== "en_cours" && parsed.status !== "finalisee") ||
      !Array.isArray(parsed.messages)
    ) {
      return null;
    }
    return {
      phase: parsed.phase,
      status: parsed.status,
      messages: parsed.messages.filter(
        (message): message is TemplateMessage =>
          message !== null &&
          typeof message === "object" &&
          typeof message.id === "string" &&
          typeof message.content === "string" &&
          (message.role === "user" || message.role === "assistant") &&
          typeof message.at === "string",
      ),
    };
  } catch {
    return null;
  }
}

const EDITOR_BLOCKED_ACTIONS = new Set<TemplateAction["action"]>([
  "submitIdentity",
  "requestOtp",
  "verifyOtp",
  "sendMessage",
  "attachFile",
  "removeAttachment",
  "finish",
  "selectFallback",
  "openCollectionForm",
  "submitCollection",
  "openMedia",
  "openWidget",
  "closeWidget",
  "request",
]);

function findInspectRegion(event: Event): string | null {
  for (const node of event.composedPath()) {
    if (!(node instanceof HTMLElement)) continue;
    const region = node.dataset.onirRegion;
    if (region !== undefined && region !== "") return region;
  }
  return null;
}

function inspectRoot(element: HTMLElement): ShadowRoot | HTMLElement | null {
  return element.shadowRoot ?? element;
}

function applyInspectStyles(
  root: ShadowRoot | HTMLElement,
  hovered: string | null,
  selected: string | null,
): void {
  for (const node of root.querySelectorAll<HTMLElement>("[data-onir-region]")) {
    const region = node.dataset.onirRegion ?? "";
    const active = region === selected;
    const hover = region === hovered && !active;
    node.style.outline = active ? "2px solid #f59e0b" : hover ? "2px solid #4f8cff" : "";
    node.style.outlineOffset = active || hover ? "3px" : "";
  }
}

function clearInspectStyles(root: ShadowRoot | HTMLElement): void {
  for (const node of root.querySelectorAll<HTMLElement>("[data-onir-region]")) {
    node.style.outline = "";
    node.style.outlineOffset = "";
  }
}

/** Les endpoints chat renvoient `createdAt` ; le contrat template attend `at`. */
function withAt(message: TemplateMessage, allowAttachments: boolean): TemplateMessage {
  if (allowAttachments) return message;
  const { attachments: _attachments, ...withoutAttachments } = message;
  return withoutAttachments;
}

/** Convertit un message API en message de contrat template (ADR-0043). */
export function fromApiMessage(
  message: ApiChatMessage,
  allowAttachments: boolean,
): TemplateMessage {
  const operator = message.role === "operator";
  return withAt(
    {
      id: message.id,
      role: message.role === "user" ? "user" : "assistant",
      content: message.content,
      medias: message.medias,
      ...(message.blocks === undefined ? {} : { blocks: message.blocks }),
      ...(message.sources === undefined ? {} : { sources: message.sources }),
      ...(message.sourceEnrichment === undefined
        ? {}
        : { sourceEnrichment: message.sourceEnrichment }),
      at: message.createdAt,
      ...(operator ? { authorName: message.authorName ?? "Conseiller" } : {}),
      ...(message.attachments === undefined ? {} : { attachments: message.attachments }),
    },
    allowAttachments,
  );
}

function FallbackPanel({
  menu,
  onSelect,
}: {
  menu: FallbackMenu;
  onSelect: (questionId: string) => void;
}) {
  return (
    <section className="chat-fallback" aria-live="polite">
      <p>{menu.intro}</p>
      {menu.questions.length > 0 ? (
        <div className="chat-fallback-options">
          {menu.questions.map((question) => (
            <button
              key={question.id}
              type="button"
              className="btn ghost small"
              onClick={() => onSelect(question.id)}
            >
              {question.label}
            </button>
          ))}
        </div>
      ) : (
        <p className="hint">Aucune question de secours n’est configurée.</p>
      )}
      {menu.showCollectionForm ? (
        <p className="hint">Le modèle de fiches reste disponible dans le formulaire du chatbot.</p>
      ) : null}
    </section>
  );
}

type LiveContext = TemplateContextPayload & {
  actions: TemplateActions;
  data: TemplateDataApi;
  on(event: "state" | "resources" | "error", cb: (payload: unknown) => void): () => void;
};

/**
 * Shell hôte d'un template visuel (ADR-0019) : charge le bundle, injecte le
 * **contexte gelé** et **exécute les actions** (session, chat, média, fiche) côté
 * hôte. Le template n'accède jamais à l'API directement.
 */
export function TemplateHost(props: Parameters<typeof TemplateHostRuntime>[0]) {
  if (props.preview || !isRegisteredAccountPage(props.baseContext)) {
    return <TemplateHostRuntime {...props} />;
  }
  return (
    <RegisteredLogoutBoundary
      key={props.token}
      endpoint={`${appAuthBaseUrl(props.platform ?? "/api/chat")}/logout`}
    >
      <TemplateHostRuntime {...props} />
    </RegisteredLogoutBoundary>
  );
}

function TemplateHostRuntime({
  token,
  template,
  baseContext,
  conversationId: initialConversationId,
  initialMessages,
  anonymous = false,
  platform = "/api/chat",
  preview = false,
  editorActive = false,
  selectedRegion = null,
  onRegionHover,
  onRegionSelect,
  previewStorageKey,
}: {
  token: string;
  template: TemplateSpec;
  baseContext: TemplateContextPayload;
  conversationId: string | null;
  initialMessages: TemplateMessage[];
  /** Mode anonyme : démarrage direct en chat, session créée au premier message. */
  anonymous?: boolean;
  /** Base des endpoints hôte (surchargée par le harness de dev). */
  platform?: string;
  /** Mode aperçu : les actions sont simulées localement (aucun appel API). */
  preview?: boolean;
  /** Mode inspection de zones (ADR-0105). */
  editorActive?: boolean;
  selectedRegion?: string | null;
  onRegionHover?: (regionId: string | null) => void;
  onRegionSelect?: (regionId: string) => void;
  /** Clé sessionStorage réservée à l’aperçu simulé. */
  previewStorageKey?: string;
}) {
  const [previewInitialState] = useState<StoredPreviewState | null>(() =>
    preview ? readPreviewState(previewStorageKey) : null,
  );
  const [conversationId, setConversationId] = useState<string | null>(initialConversationId);
  const [messages, setMessages] = useState<TemplateMessage[]>(
    previewInitialState?.messages ?? initialMessages,
  );
  const [status, setStatus] = useState<"en_cours" | "finalisee">(
    previewInitialState?.status ?? baseContext.state.status,
  );
  const [phase, setPhase] = useState<"identity" | "otp" | "auth" | "chat">(
    previewInitialState?.phase ?? baseContext.state.phase,
  );
  const [authState, setAuthState] = useState<TemplateAuthState>(
    baseContext.state.auth ?? {
      step: "login",
      email: null,
      message: null,
      error: null,
      twoFactorRequired: false,
      registrationRequiresApproval: false,
    },
  );
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackMenu, setFallbackMenu] = useState<FallbackMenu | null>(null);
  useToastOnMessage(error);
  const [height, setHeight] = useState(640);
  const [pendingAttachments, setPendingAttachments] = useState<TemplateAttachment[]>([]);
  const pendingAttachmentsRef = useRef<TemplateAttachment[]>([]);
  const [privacyAccepted, setPrivacyAccepted] = useState(
    baseContext.state.privacyAccepted === true,
  );
  const privacyAcceptedRef = useRef(baseContext.state.privacyAccepted === true);
  const [generatedFiches, setGeneratedFiches] = useState<TemplateGeneratedFiche[]>([]);
  const [collectionActiveFicheKey, setCollectionActiveFicheKey] = useState<string | null>(
    baseContext.state.collectionForm?.activeFicheKey ?? null,
  );
  const [transport, setTransport] = useState<"sse" | "polling">("sse");
  const [elementMounted, setElementMounted] = useState(0);
  const [hoveredRegion, setHoveredRegion] = useState<string | null>(null);
  const surface = baseContext.surface;
  const supportsProfile = template.capabilities.includes("accountProfile");
  const supportsSecurity = template.capabilities.includes("accountSecurity");
  const account = useMemo(() => {
    const state = registeredAccountState(baseContext, phase);
    return state === undefined
      ? undefined
      : {
          ...state,
          profileAvailable: state.authenticated && supportsProfile && !editorActive,
          securityAvailable: state.authenticated && supportsSecurity && !editorActive,
        };
  }, [baseContext, phase, supportsProfile, supportsSecurity, editorActive]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const profileEndpoint = `${appAuthBaseUrl(platform)}/profile`;
  const profileRequests = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    profileRequests.current = controller;
    return () => {
      controller.abort();
      profileRequests.current = null;
    };
  }, []);
  const profileRequest = useCallback(
    async (patch?: AccountProfilePatch, signal?: AbortSignal): Promise<AccountProfileResult> => {
      if (account?.authenticated !== true || editorActive) return accountProfileError();
      if (preview) return previewAccountProfile(patch);
      const lifetime = profileRequests.current?.signal;
      if (lifetime === undefined || lifetime.aborted) return accountProfileError();
      const result = await requestAccountProfile(
        profileEndpoint,
        token,
        patch,
        signal === undefined ? lifetime : AbortSignal.any([signal, lifetime]),
      );
      return lifetime.aborted ? accountProfileError() : result;
    },
    [account?.authenticated, editorActive, preview, profileEndpoint, token],
  );
  const registeredLogout = useRegisteredLogout();

  const conversationRef = useRef<string | null>(initialConversationId);
  const sessionPromiseRef = useRef<Promise<string | null> | null>(null);
  const listenersRef = useRef<Map<string, Set<(payload: unknown) => void>>>(new Map());
  const mountRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const elementRef = useRef<HTMLElement | null>(null);
  const restoredMessages = previewInitialState?.messages ?? initialMessages;
  const lastAtRef = useRef<string | null>(
    restoredMessages.length === 0 ? null : (restoredMessages.at(-1)?.at ?? null),
  );
  /** Messages optimistes en attente du message serveur correspondant. */
  const optimisticUserMessagesRef = useRef<Array<{ id: string; content: string }>>([]);
  const localMessageSequenceRef = useRef(0);
  const allowAttachments = template.capabilities.includes("attachments");
  const directCollection =
    template.capabilities.includes("modelForm") &&
    (baseContext.aiEnabled === false || !template.capabilities.includes("messages"));

  const receiveMessages = useCallback((incoming: TemplateMessage[]): void => {
    if (incoming.length === 0) return;
    const matchedLocalIds = new Set<string>();
    for (const message of incoming) {
      if (message.role !== "user") continue;
      const content = message.content.trim();
      const index = optimisticUserMessagesRef.current.findIndex(
        (entry) => entry.content === content,
      );
      if (index < 0) continue;
      const [matched] = optimisticUserMessagesRef.current.splice(index, 1);
      if (matched !== undefined) matchedLocalIds.add(matched.id);
    }
    setMessages((previous) => {
      const withoutOptimistic =
        matchedLocalIds.size === 0
          ? previous
          : previous.filter((message) => !matchedLocalIds.has(message.id));
      return mergeTemplateMessages(withoutOptimistic, incoming);
    });
    for (const message of incoming) {
      if (lastAtRef.current === null || message.at > lastAtRef.current)
        lastAtRef.current = message.at;
    }
  }, []);

  // Temps réel (ADR-0043) : SSE nominal, polling 4 s en secours.
  useEffect(() => {
    if (preview || conversationId === null) return;
    if (typeof window === "undefined" || typeof EventSource === "undefined") {
      setTransport("polling");
      return;
    }
    const params = new URLSearchParams({ conversationId });
    if (lastAtRef.current !== null) params.set("after", lastAtRef.current);
    const source = new EventSource(`${platform}/stream?${params.toString()}`);
    let closed = false;
    const onMessage = (event: MessageEvent<string>): void => {
      if (closed || conversationRef.current !== conversationId) return;
      try {
        receiveMessages([
          fromApiMessage(JSON.parse(event.data) as ApiChatMessage, allowAttachments),
        ]);
      } catch {
        // Trame illisible : le polling corrigera.
      }
    };
    const onOpen = (): void => {
      if (!closed && conversationRef.current === conversationId) setTransport("sse");
    };
    const onError = (): void => {
      if (closed || conversationRef.current !== conversationId) return;
      closed = true;
      source.close();
      setTransport("polling");
    };
    source.addEventListener("open", onOpen);
    source.addEventListener("message", onMessage as EventListener);
    source.addEventListener("error", onError);
    return () => {
      closed = true;
      source.close();
    };
  }, [allowAttachments, conversationId, platform, preview, receiveMessages]);

  useEffect(() => {
    if (preview || conversationId === null || transport !== "polling") return;
    let cancelled = false;
    const poll = async (): Promise<void> => {
      if (document.visibilityState === "hidden") return;
      const params = new URLSearchParams({ conversationId });
      if (lastAtRef.current !== null) params.set("after", lastAtRef.current);
      try {
        const response = await fetch(`${platform}/messages?${params.toString()}`, {
          cache: "no-store",
        });
        const json = (await response.json()) as { messages?: ApiChatMessage[] };
        if (
          cancelled ||
          conversationRef.current !== conversationId ||
          !response.ok ||
          json.messages === undefined
        )
          return;
        receiveMessages(json.messages.map((message) => fromApiMessage(message, allowAttachments)));
      } catch {
        // Échec silencieux : le prochain tick réessaie.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [allowAttachments, conversationId, platform, preview, receiveMessages, transport]);

  const postWidget = useCallback(
    (message: { type: "open"; width?: number; height?: number } | { type: "close" }): void => {
      if (surface !== "widget" || typeof window === "undefined" || window.parent === window) return;
      window.parent.postMessage({ __onirWidget: 1, ...message }, "*");
    },
    [surface],
  );

  const emit = useCallback((event: string, payload: unknown): void => {
    const set = listenersRef.current.get(event);
    if (set) for (const cb of set) cb(payload);
  }, []);

  const ensureConversation = useCallback(async (): Promise<string | null> => {
    if (conversationRef.current !== null) return conversationRef.current;
    if (!anonymous) return null;
    if (sessionPromiseRef.current !== null) return sessionPromiseRef.current;
    const promise = (async () => {
      const response = await fetch(`${platform}/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          loadedAt: Date.now() - 5000,
          surface,
          consentement: privacyAcceptedRef.current === true,
        }),
      }).catch(() => null);
      const json = (await response?.json().catch(() => null)) as {
        conversationId?: string;
        messages?: ApiChatMessage[];
        error?: string;
      } | null;
      if (response?.ok !== true || typeof json?.conversationId !== "string") {
        setError(json?.error ?? "Démarrage de la discussion impossible");
        return null;
      }
      conversationRef.current = json.conversationId;
      setConversationId(json.conversationId);
      if (json.messages !== undefined && json.messages.length > 0) {
        const converted = json.messages.map((message) => fromApiMessage(message, allowAttachments));
        setMessages(converted);
        const latest = converted[converted.length - 1];
        if (latest !== undefined) lastAtRef.current = latest.at;
      }
      return json.conversationId;
    })();
    sessionPromiseRef.current = promise;
    try {
      return await promise;
    } finally {
      sessionPromiseRef.current = null;
    }
  }, [allowAttachments, anonymous, platform, surface, token]);

  const uploadAttachment = useCallback(
    async (fieldName: string, file: File): Promise<void> => {
      if (preview || !template.capabilities.includes("attachments")) return;
      if (directCollection) {
        const form = new FormData();
        form.append("token", token);
        form.append("surface", surface);
        form.append("fieldName", fieldName);
        form.append("fichier", file);
        try {
          const response = await fetch(`${platform}/fiche-collection/attachments`, {
            method: "POST",
            body: form,
          });
          const json = (await response.json()) as {
            attachment?: TemplateAttachment;
            error?: string;
          };
          if (!response.ok || json.attachment === undefined) {
            setError(json.error ?? "Envoi du fichier impossible");
            return;
          }
          const nextAttachments = [
            ...pendingAttachmentsRef.current,
            json.attachment as TemplateAttachment,
          ];
          pendingAttachmentsRef.current = nextAttachments;
          setPendingAttachments(nextAttachments);
        } catch {
          setError("Erreur réseau pendant l'envoi du fichier");
        }
        return;
      }
      const activeConversationId = await ensureConversation();
      if (activeConversationId === null) return;
      const form = new FormData();
      form.append("conversationId", activeConversationId);
      form.append("fieldName", fieldName);
      form.append("fichier", file);
      try {
        const response = await fetch(`${platform}/attachments`, {
          method: "POST",
          body: form,
        });
        const json = (await response.json()) as {
          attachment?: TemplateAttachment;
          error?: string;
        };
        if (!response.ok || json.attachment === undefined) {
          setError(json.error ?? "Envoi du fichier impossible");
          return;
        }
        const nextAttachments = [
          ...pendingAttachmentsRef.current,
          json.attachment as TemplateAttachment,
        ];
        pendingAttachmentsRef.current = nextAttachments;
        setPendingAttachments(nextAttachments);
      } catch {
        setError("Erreur réseau pendant l'envoi du fichier");
      }
    },
    [directCollection, ensureConversation, platform, preview, surface, template, token],
  );

  const removeAttachment = useCallback(
    async (attachmentId: string): Promise<void> => {
      if (!template.capabilities.includes("attachments")) return;
      pendingAttachmentsRef.current = pendingAttachmentsRef.current.filter(
        (attachment) => attachment.id !== attachmentId,
      );
      setPendingAttachments(pendingAttachmentsRef.current);
      if (preview) return;
      if (directCollection) {
        await fetch(
          `${platform}/fiche-collection/attachments/${encodeURIComponent(attachmentId)}?token=${encodeURIComponent(token)}`,
          { method: "DELETE" },
        ).catch(() => undefined);
        return;
      }
      const activeConversationId = await ensureConversation();
      if (activeConversationId === null) return;
      await fetch(
        `${platform}/attachments/${attachmentId}?conversationId=${encodeURIComponent(
          activeConversationId,
        )}`,
        { method: "DELETE" },
      ).catch(() => undefined);
    },
    [directCollection, ensureConversation, platform, preview, template, token],
  );

  const selectFallbackQuestion = useCallback(
    async (questionId: string): Promise<void> => {
      if (conversationId === null) return;
      try {
        const response = await fetch(`${platform}/fallback`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId, action: "select", questionId }),
        });
        const json = (await response.json().catch(() => null)) as {
          userMessage?: ApiChatMessage;
          message?: ApiChatMessage;
          error?: string;
        } | null;
        if (!response.ok) {
          setError(json?.error ?? "Réponse de secours indisponible");
          return;
        }
        setError(null);
        if (json?.userMessage !== undefined) {
          receiveMessages([fromApiMessage(json.userMessage, allowAttachments)]);
        }
        if (json?.message !== undefined) {
          receiveMessages([fromApiMessage(json.message, allowAttachments)]);
        }
      } catch {
        setError("Erreur réseau, veuillez réessayer");
      }
    },
    [allowAttachments, conversationId, platform, receiveMessages],
  );

  const loadFallbackMenu = useCallback(
    async (activeConversationId: string): Promise<boolean> => {
      try {
        const response = await fetch(`${platform}/fallback`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: activeConversationId, action: "menu" }),
        });
        if (!response.ok) return false;
        const json = (await response.json()) as FallbackMenu;
        if (!Array.isArray(json.questions)) return false;
        setFallbackMenu(json);
        return true;
      } catch {
        return false;
      }
    },
    [platform],
  );

  const startRegisteredConversationPreview = useCallback(async (): Promise<void> => {
    setPhase("chat");
    setMessages([
      {
        id: "preview-auth-chat",
        role: "assistant",
        content: "(aperçu) Connexion réussie, la discussion démarre.",
        medias: [],
        at: new Date().toISOString(),
      },
    ]);
  }, []);

  const authBaseUrl = appAuthBaseUrl(platform);

  const startRegisteredConversation = useCallback(async (): Promise<void> => {
    const response = await fetch(`${platform}/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        token,
        loadedAt: Date.now() - 5000,
        consentement: true,
        ...(surface === "widget" ? { surface } : {}),
      }),
    });
    const json = (await response.json().catch(() => ({}))) as {
      conversationId?: string;
      messages?: ApiChatMessage[];
      error?: string;
    };
    if (!response.ok || typeof json.conversationId !== "string") {
      throw new Error(json.error ?? "Démarrage de la discussion impossible");
    }
    conversationRef.current = json.conversationId;
    setConversationId(json.conversationId);
    const converted = (json.messages ?? []).map((message) =>
      fromApiMessage(message, allowAttachments),
    );
    setMessages(converted);
    const latest = converted[converted.length - 1];
    if (latest !== undefined) lastAtRef.current = latest.at;
    setPhase("chat");
  }, [allowAttachments, platform, surface, token]);

  const postAuth = useCallback(
    async (path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const response = await fetch(`${authBaseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ token, ...body }),
      });
      const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) {
        const message = typeof json.error === "string" ? json.error : "Authentification impossible";
        setAuthState((current) => ({ ...current, error: message }));
        throw new Error(message);
      }
      return json;
    },
    [authBaseUrl, token],
  );

  const actions = useMemo<TemplateActions>(
    () => ({
      submitIdentity: (data) => {
        if (anonymous || surface === "widget") return;
        if (preview) {
          setPhase("chat");
          setMessages([
            {
              id: "preview-1",
              role: "assistant",
              content: `(aperçu) Bonjour ${data.nom}, parlez-moi de votre projet.`,
              medias: [],
              at: new Date().toISOString(),
            },
          ]);
          return;
        }
        void (async () => {
          try {
            const response = await fetch(`${platform}/session`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token, ...data, loadedAt: Date.now() - 5000 }),
            });
            const json = (await response.json()) as {
              conversationId?: string;
              messages?: ApiChatMessage[];
              error?: string;
            };
            if (!response.ok || typeof json.conversationId !== "string") {
              setError(json.error ?? "Démarrage impossible");
              return;
            }
            conversationRef.current = json.conversationId;
            setConversationId(json.conversationId);
            const converted = (json.messages ?? []).map((message) =>
              fromApiMessage(message, allowAttachments),
            );
            setMessages(converted);
            const latest = converted[converted.length - 1];
            if (latest !== undefined) lastAtRef.current = latest.at;
            setPhase("chat");
          } catch {
            setError("Erreur réseau, veuillez réessayer");
          }
        })();
      },
      registerAppUser: async (data) => {
        if (preview) {
          setAuthState({
            step: "verify_email",
            email: data.email,
            challengeId: "preview-auth",
            error: null,
          });
          return { step: "verify_email", challengeId: "preview-auth" };
        }
        const json = await postAuth("/register", {
          email: data.email,
          password: data.password,
          consentement: data.consentement === true,
          ...(data.nom === undefined ? {} : { nom: data.nom }),
          ...(data.prenom === undefined ? {} : { prenom: data.prenom }),
          ...(data.profileData === undefined ? {} : { profileData: data.profileData }),
        });
        if (json.step === "login") {
          setAuthState((current) => ({
            ...current,
            step: "login",
            email: data.email,
            challengeId: null,
            message:
              typeof json.message === "string"
                ? json.message
                : "Votre compte existe déjà. Connectez-vous.",
            error: null,
          }));
          return publicAuthStep(json);
        }
        const step = json.step === "verify_email" ? "verify_email" : "pending_approval";
        setAuthState((current) => ({
          ...current,
          step,
          email: data.email,
          challengeId: typeof json.challengeId === "string" ? json.challengeId : null,
          message: typeof json.message === "string" ? json.message : null,
          error: null,
        }));
        return publicAuthStep(json);
      },
      loginAppUser: async (data) => {
        if (preview) {
          await startRegisteredConversationPreview();
          return { step: "authenticated" };
        }
        const json = await postAuth("/login", { email: data.email, password: data.password });
        if (json.step === "pending_approval") {
          setAuthState((current) => ({
            ...current,
            step: "pending_approval",
            email: data.email,
            challengeId: null,
            message:
              typeof json.message === "string"
                ? json.message
                : "Votre inscription est en attente de validation administrateur.",
            error: null,
          }));
          return publicAuthStep(json);
        }
        if (json.step === "verify_email") {
          setAuthState((current) => ({
            ...current,
            step: "verify_email",
            email: data.email,
            challengeId: typeof json.challengeId === "string" ? json.challengeId : null,
            message: "Un nouveau code de vérification a été envoyé.",
            error: null,
          }));
          return publicAuthStep(json);
        }
        if (json.step === "pending_approval") {
          setAuthState((current) => ({
            ...current,
            step: "pending_approval",
            email: data.email,
            challengeId: null,
            message:
              typeof json.message === "string"
                ? json.message
                : "Votre inscription est en attente de validation par un administrateur.",
            error: null,
          }));
          return publicAuthStep(json);
        }
        if (json.step === "two_factor") {
          setAuthState((current) => ({
            ...current,
            step: "two_factor",
            email: data.email,
            challengeId: typeof json.challengeId === "string" ? json.challengeId : null,
            message: "Un code de connexion a été envoyé par email.",
            error: null,
          }));
          return publicAuthStep(json);
        }
        if (json.step === "authenticated") {
          setAuthState((current) => ({
            ...current,
            step: "login",
            error: null,
            challengeId: null,
          }));
          await startRegisteredConversation();
        }
        return publicAuthStep(json);
      },
      verifyAuthOtp: async (data) => {
        if (preview) {
          setPhase("chat");
          return;
        }
        const isTwoFactor = authState.step === "two_factor";
        const path = isTwoFactor ? "/two-factor/verify" : "/verify-email";
        const json = await postAuth(path, { challengeId: data.challengeId, code: data.code });
        if (isTwoFactor) {
          setAuthState((current) => ({ ...current, error: null, challengeId: null }));
          await startRegisteredConversation();
          return;
        }
        if (json.status === "pending_approval") {
          setAuthState((current) => ({
            ...current,
            step: "pending_approval",
            message:
              "Votre email est vérifié. Votre inscription attend la validation d’un administrateur.",
            error: null,
            challengeId: null,
          }));
        } else {
          setAuthState((current) => ({
            ...current,
            step: "login",
            message: "Votre inscription est active. Vous pouvez vous connecter.",
            error: null,
            challengeId: null,
          }));
        }
      },
      resendAuthOtp: async (data) => {
        if (preview) {
          setAuthState((current) => ({
            ...current,
            challengeId: "preview-resent",
            message: "Code simulé (aucun email envoyé)",
            error: null,
          }));
          return;
        }
        if (
          (authState.step !== "two_factor" && authState.step !== "verify_email") ||
          data.challengeId !== authState.challengeId
        )
          throw new Error("Demande de code invalide");
        const json = await postAuth("/auth-otp/resend", { challengeId: data.challengeId });
        if (
          (json.step === "verify_email" || json.step === "two_factor") &&
          typeof json.challengeId === "string"
        ) {
          setAuthState((current) => ({
            ...current,
            step: json.step as "verify_email" | "two_factor",
            challengeId: json.challengeId as string,
            message: "Un nouveau code a été envoyé.",
            error: null,
          }));
        } else if (json.step === "pending_approval") {
          setAuthState((current) => ({
            ...current,
            step: "pending_approval",
            challengeId: null,
            message: typeof json.message === "string" ? json.message : "Inscription en attente",
            error: null,
          }));
        } else throw new Error("Renvoi non confirmé");
      },
      openAccountSecurity: () => {
        if (account?.securityAvailable === true) setSecurityOpen(true);
      },
      openAccountProfile: () => {
        if (account?.profileAvailable === true) setProfileOpen(true);
      },
      loadAccountProfile: async () =>
        account?.profileAvailable === true ? profileRequest() : accountProfileError(),
      updateAccountProfile: async (input) => {
        if (account?.profileAvailable !== true) return accountProfileError();
        const patch = parseAccountProfilePatch(input);
        return patch === null
          ? accountProfileError("PROFILE_INVALID", "Profil invalide")
          : profileRequest(patch);
      },
      logoutAppUser: async () => {
        if (!isRegisteredAccountPage(baseContext)) {
          throw new Error("Compte utilisateur indisponible sur cette surface");
        }
        if (!preview) {
          if (registeredLogout === null) throw new Error("Déconnexion indisponible");
          await registeredLogout();
          return;
        }
        // Aperçu : aucun appel d'authentification réel.
        conversationRef.current = null;
        sessionPromiseRef.current = null;
        lastAtRef.current = null;
        optimisticUserMessagesRef.current = [];
        setConversationId(null);
        setMessages([]);
        setPendingAttachments([]);
        setGeneratedFiches([]);
        setFallbackMenu(null);
        setTyping(false);
        setError(null);
        setStatus("en_cours");
        setPhase("auth");
        setAuthState({
          ...baseContext.state.auth,
          step: "login",
          email: null,
          message: null,
          error: null,
          challengeId: null,
        });
      },
      requestOtp: async (data) => {
        if (preview) {
          return {
            challengeId: "preview-otp",
            expiresAt: new Date(Date.now() + 600000).toISOString(),
            transport: "platform",
          };
        }
        const response = await fetch(`${platform}/otp/request`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            email: data.email,
            consentement: data.consentement === true,
            surface,
          }),
        });
        const json = (await response.json()) as TemplateOtpChallenge & { error?: string };
        if (!response.ok || typeof json.challengeId !== "string") {
          throw new Error(json.error ?? "Impossible d'envoyer le code");
        }
        return json;
      },
      verifyOtp: async (data) => {
        if (preview) {
          setPhase("chat");
          setMessages([
            {
              id: "preview-otp-chat",
              role: "assistant",
              content: "(aperçu) Email vérifié, la discussion peut démarrer.",
              medias: [],
              at: new Date().toISOString(),
            },
          ]);
          return;
        }
        const response = await fetch(`${platform}/otp/verify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, challengeId: data.challengeId, code: data.code, surface }),
        });
        const json = (await response.json()) as {
          conversationId?: string;
          messages?: ApiChatMessage[];
          error?: string;
        };
        if (!response.ok || typeof json.conversationId !== "string") {
          throw new Error(json.error ?? "Code invalide ou expiré");
        }
        const converted = (json.messages ?? []).map((message) =>
          fromApiMessage(message, allowAttachments),
        );
        conversationRef.current = json.conversationId;
        setConversationId(json.conversationId);
        setMessages(converted);
        const latest = converted[converted.length - 1];
        if (latest !== undefined) lastAtRef.current = latest.at;
        setPhase("chat");
      },
      sendMessage: (content, requestedIds) => {
        const text = content.trim();
        const attachments =
          requestedIds === undefined || requestedIds.length === 0
            ? pendingAttachments
            : pendingAttachments.filter((attachment) => requestedIds.includes(attachment.id));
        if (text === "" && attachments.length === 0) return;
        if (preview) {
          const at = new Date().toISOString();
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", content: text, medias: [], attachments, at },
          ]);
          setTyping(true);
          setTimeout(() => {
            setTyping(false);
            setMessages((prev) => [
              ...prev,
              {
                id: `a-${Date.now()}`,
                role: "assistant",
                content: `(aperçu) Merci, noté : « ${text} ».`,
                medias: [],
                at: new Date().toISOString(),
              },
            ]);
          }, 500);
          return;
        }
        void (async () => {
          setError(null);
          localMessageSequenceRef.current += 1;
          const userId = `local-${Date.now()}-${localMessageSequenceRef.current}`;
          optimisticUserMessagesRef.current.push({ id: userId, content: text });
          setMessages((prev) => {
            // Le SSE a pu déjà réconcilier ce message avant ce rendu.
            if (!optimisticUserMessagesRef.current.some((entry) => entry.id === userId)) {
              return prev;
            }
            return [
              ...prev,
              {
                id: userId,
                role: "user",
                content: text,
                medias: [],
                attachments,
                at: new Date().toISOString(),
              },
            ];
          });
          const removeLocal = (): void => {
            optimisticUserMessagesRef.current = optimisticUserMessagesRef.current.filter(
              (entry) => entry.id !== userId,
            );
            setMessages((previous) => previous.filter((message) => message.id !== userId));
          };
          const activeConversationId = await ensureConversation();
          if (activeConversationId === null) {
            removeLocal();
            return;
          }
          if (text !== "") setTyping(true);
          // Capacité `userState` (ADR-0020) : l'HÔTE appelle /api/chat/state — le
          // template ne touche JAMAIS l'API. Double garde : capacité + flag lien.
          if (
            text !== "" &&
            template.capabilities.includes("userState") &&
            baseContext.link.userStateEnabled
          ) {
            void (async () => {
              try {
                const stateResponse = await fetch(`${platform}/state`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ conversationId: activeConversationId, content: text }),
                });
                if (!stateResponse.ok) return;
                const stateJson = (await stateResponse.json()) as {
                  state?: unknown;
                  confidence?: unknown;
                };
                const rawState = stateJson.state;
                if (!isUserState(rawState)) return;
                const confidence =
                  typeof stateJson.confidence === "number" ? stateJson.confidence : 0;
                setMessages((prev) =>
                  prev.map((entry) =>
                    entry.id === userId
                      ? { ...entry, userState: { label: rawState, confidence } }
                      : entry,
                  ),
                );
              } catch {
                // Fail-open : aucune réaction d'état si la détection échoue.
              }
            })();
          }
          try {
            const response = await fetchChatWithIdempotentRetry(platform, {
              conversationId: activeConversationId,
              content: text,
              clientMessageId: crypto.randomUUID(),
              attachmentIds: attachments.map((attachment) => attachment.id),
            });
            const json = (await response.json()) as {
              userMessage?: ApiChatMessage;
              message?: ApiChatMessage | null;
              connaissances?: TemplateMessage["knowledge"];
              error?: string;
            };
            if (conversationRef.current !== activeConversationId) return;
            if (!response.ok) {
              const fallbackAvailable = response.headers.get("x-chat-fallback") === "1";
              if (
                fallbackAvailable &&
                [409, 502, 503].includes(response.status) &&
                (await loadFallbackMenu(activeConversationId))
              ) {
                setError(null);
                return;
              }
              removeLocal();
              setError(json.error ?? "Réponse impossible pour le moment");
              return;
            }
            setFallbackMenu(null);
            setPendingAttachments([]);
            if (json.userMessage !== undefined) {
              setMessages((prev) => prev.filter((message) => message.id !== userId));
              receiveMessages([fromApiMessage(json.userMessage, allowAttachments)]);
            }
            const answer =
              json.message === undefined || json.message === null
                ? null
                : template.capabilities.includes("knowledge") && json.connaissances !== undefined
                  ? {
                      ...fromApiMessage(json.message, allowAttachments),
                      knowledge: json.connaissances,
                    }
                  : fromApiMessage(json.message, allowAttachments);
            if (answer !== null) {
              receiveMessages([answer]);
            }
          } catch {
            if (conversationRef.current === activeConversationId) {
              removeLocal();
              setError("Erreur réseau, veuillez réessayer");
            }
          } finally {
            if (conversationRef.current === activeConversationId) setTyping(false);
          }
        })();
      },
      attachFile: uploadAttachment,
      removeAttachment,
      selectFallback: (questionId) => {
        void selectFallbackQuestion(questionId);
      },
      openCollectionForm: () => {
        setFallbackMenu(null);
      },
      submitCollection: async (payload) => {
        const activeConversationId = conversationId ?? (await ensureConversation());
        if (activeConversationId === null) return;
        try {
          const response = await fetch(`${platform}/fields`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              conversationId: activeConversationId,
              values: payload.values,
              ...(payload.ficheKey === undefined ? {} : { ficheKey: payload.ficheKey }),
              ...(payload.ficheInstanceId === undefined
                ? {}
                : { ficheInstanceId: payload.ficheInstanceId }),
            }),
          });
          const json = (await response.json().catch(() => null)) as {
            error?: string;
            ficheInstanceId?: string;
          } | null;
          if (!response.ok) {
            setError(json?.error ?? "Enregistrement du formulaire impossible");
            return;
          }
          setError(null);
          setFallbackMenu(null);
          const refreshed = await fetch(
            `${platform}/messages?conversationId=${encodeURIComponent(activeConversationId)}`,
            { cache: "no-store" },
          ).catch(() => null);
          if (refreshed?.ok) {
            const jsonMessages = (await refreshed.json().catch(() => null)) as {
              messages?: ApiChatMessage[];
            } | null;
            if (Array.isArray(jsonMessages?.messages)) {
              const converted = jsonMessages.messages.map((message) =>
                fromApiMessage(message, allowAttachments),
              );
              setMessages(converted);
              const latest = converted[converted.length - 1];
              if (latest !== undefined) lastAtRef.current = latest.at;
            }
          }
        } catch {
          setError("Erreur réseau, veuillez réessayer");
        }
      },
      acceptPrivacy: async (accepted: boolean) => {
        privacyAcceptedRef.current = accepted === true;
        setPrivacyAccepted(accepted === true);
      },
      submitFiche: async (payload) => {
        if (preview) {
          return { ok: true, ficheId: "preview-fiche", ficheKey: payload.ficheKey ?? "fiche" };
        }
        try {
          const response = await fetch(`${platform}/fiche-collection`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              token,
              surface,
              values: payload.values,
              ...(payload.ficheKey === undefined ? {} : { ficheKey: payload.ficheKey }),
              ...(payload.ficheInstanceId === undefined
                ? {}
                : { ficheInstanceId: payload.ficheInstanceId }),
              attachments: pendingAttachmentsRef.current.map((attachment) => ({
                attachmentId: attachment.id,
                fieldName: attachment.fieldName,
              })),
            }),
          });
          const json = (await response.json().catch(() => null)) as {
            ok?: boolean;
            ficheId?: string;
            ficheKey?: string;
            status?: string;
            errors?: Record<string, string> | string[];
            error?: string;
          } | null;
          if (!response.ok || json?.ok !== true) {
            setError(json?.error ?? "Enregistrement du formulaire impossible");
            return {
              ok: false,
              ...(json?.errors === undefined ? {} : { errors: json.errors }),
            };
          }
          setError(null);
          pendingAttachmentsRef.current = [];
          setPendingAttachments([]);
          return {
            ok: true,
            ...(json.ficheId === undefined ? {} : { ficheId: json.ficheId }),
            ...(json.ficheKey === undefined ? {} : { ficheKey: json.ficheKey }),
            ...(json.status === undefined ? {} : { status: json.status }),
          };
        } catch {
          setError("Erreur réseau, veuillez réessayer");
          return { ok: false };
        }
      },
      finish: () => {
        if (anonymous && surface !== "widget") {
          setStatus("finalisee");
          return;
        }
        if (preview) {
          setStatus("finalisee");
          return;
        }
        void (async () => {
          const activeConversationId = conversationId ?? (await ensureConversation());
          if (activeConversationId === null) return;
          const submitFinish = async (abandonPending: boolean) => {
            const response = await fetch(`${platform}/finish`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                conversationId: activeConversationId,
                ...(abandonPending ? { abandonPending: true } : {}),
              }),
            });
            const json = (await response.json().catch(() => null)) as {
              error?: string;
              fiches?: Array<{
                fiche?: {
                  ficheKey?: string | null;
                  definition?: { label?: string } | null;
                };
                markdown?: string;
                pdfBase64?: string;
              }>;
            } | null;
            return { response, error: json?.error, json };
          };
          try {
            const first = await submitFinish(false);
            if (first.response.ok) {
              setGeneratedFiches(
                (first.json?.fiches ?? []).map((entry) => ({
                  ficheKey: entry.fiche?.ficheKey ?? "fiche",
                  label: entry.fiche?.definition?.label ?? "Fiche",
                  markdown: entry.markdown ?? "",
                  pdfBase64: entry.pdfBase64 ?? "",
                })),
              );
              setStatus("finalisee");
              return;
            }
            const message = first.error ?? "Génération impossible : pièces ou champs manquants";
            if (message.includes("encore en cours")) {
              const confirmed = window.confirm(
                `${message}\n\nTerminer avec les fiches complètes et abandonner les fiches incomplètes ?`,
              );
              if (confirmed) {
                const second = await submitFinish(true);
                if (second.response.ok) {
                  setGeneratedFiches(
                    (second.json?.fiches ?? []).map((entry) => ({
                      ficheKey: entry.fiche?.ficheKey ?? "fiche",
                      label: entry.fiche?.definition?.label ?? "Fiche",
                      markdown: entry.markdown ?? "",
                      pdfBase64: entry.pdfBase64 ?? "",
                    })),
                  );
                  setStatus("finalisee");
                  return;
                }
                setError(second.error ?? "Génération impossible");
                return;
              }
            }
            setError(message);
          } catch {
            setError("Génération impossible pour le moment");
          }
        })();
      },
      request: async (capability) => {
        if (capability === "account") return account ?? null;
        if (capability === "media") return { photos: [], liens: [] };
        if (capability === "modelForm") return baseContext.resources.modelForm;
        if (capability === "theme") return baseContext.theme;
        return baseContext.state.messages;
      },
      loadConversations: async (options) => {
        if (preview) {
          return {
            conversations: [
              {
                id: "preview-conversation-1",
                title: "Projet Aurora",
                assistantName: baseContext.link.label,
                lastMessageAt: new Date().toISOString(),
                status: "en_cours",
              },
              {
                id: "preview-conversation-2",
                title: "Question support",
                assistantName: baseContext.link.label,
                lastMessageAt: new Date(Date.now() - 86_400_000).toISOString(),
                status: "finalisee",
              },
            ],
            nextCursor: null,
          };
        }
        const params = new URLSearchParams({
          token,
          limit: String(options?.limit ?? 20),
        });
        if (options?.cursor !== undefined) params.set("cursor", options.cursor);
        if (options?.assistantId !== undefined) params.set("assistantId", options.assistantId);
        if (options?.status !== undefined) params.set("status", options.status);
        const response = await fetch(`${platform}/history?${params.toString()}`, {
          cache: "no-store",
          credentials: "include",
        });
        const json = (await response.json().catch(() => null)) as
          | (TemplateConversationPage & { error?: string })
          | null;
        if (!response.ok || json === null || !Array.isArray(json.conversations)) {
          throw new Error(json?.error ?? "Historique indisponible");
        }
        return { conversations: json.conversations, nextCursor: json.nextCursor };
      },
      openConversation: async (requestedConversationId) => {
        if (preview) {
          const isFinished = requestedConversationId === "preview-conversation-2";
          setConversationId(requestedConversationId);
          setStatus(isFinished ? "finalisee" : "en_cours");
          setMessages([
            {
              id: "preview-history-1",
              role: "user",
              content: "Bonjour, je souhaite reprendre ce projet.",
              medias: [],
              at: new Date(Date.now() - 3_600_000).toISOString(),
            },
            {
              id: "preview-history-2",
              role: "assistant",
              content: "(aperçu) Votre historique est bien chargé.",
              medias: [],
              at: new Date(Date.now() - 3_500_000).toISOString(),
            },
          ]);
          setPhase("chat");
          return;
        }
        const response = await fetch(`${platform}/history/open`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ token, conversationId: requestedConversationId }),
        });
        const json = (await response.json().catch(() => null)) as {
          conversationId?: string;
          statut?: "en_cours" | "finalisee";
          messages?: ApiChatMessage[];
          error?: string;
        } | null;
        if (!response.ok || json === null || typeof json.conversationId !== "string") {
          throw new Error(json?.error ?? "Ouverture de la conversation impossible");
        }
        const converted = (json.messages ?? []).map((message) =>
          fromApiMessage(message, allowAttachments),
        );
        conversationRef.current = json.conversationId;
        setConversationId(json.conversationId);
        setMessages(converted);
        setStatus(json.statut === "finalisee" ? "finalisee" : "en_cours");
        // Un historique vide ne doit pas hériter du curseur de la conversation précédente.
        lastAtRef.current = converted.at(-1)?.at ?? null;
        optimisticUserMessagesRef.current = [];
        setTyping(false);
        setPendingAttachments([]);
        setFallbackMenu(null);
        setError(null);
        setPhase("chat");
      },
      startConversation: async () => {
        if (preview) {
          setConversationId("preview-conversation");
          setMessages([
            {
              id: "preview-new-1",
              role: "assistant",
              content: "(aperçu) Nouvelle conversation démarrée.",
              medias: [],
              at: new Date().toISOString(),
            },
          ]);
          setStatus("en_cours");
          setPhase("chat");
          return;
        }
        const response = await fetch(`${platform}/history/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ token }),
        });
        const json = (await response.json().catch(() => null)) as {
          conversationId?: string;
          statut?: "en_cours" | "finalisee";
          messages?: ApiChatMessage[];
          error?: string;
        } | null;
        if (!response.ok || json === null || typeof json.conversationId !== "string") {
          throw new Error(json?.error ?? "Démarrage de la conversation impossible");
        }
        const converted = (json.messages ?? []).map((message) =>
          fromApiMessage(message, allowAttachments),
        );
        conversationRef.current = json.conversationId;
        setConversationId(json.conversationId);
        setMessages(converted);
        setStatus(json.statut === "finalisee" ? "finalisee" : "en_cours");
        // Un historique vide ne doit pas hériter du curseur de la conversation précédente.
        lastAtRef.current = converted.at(-1)?.at ?? null;
        optimisticUserMessagesRef.current = [];
        setTyping(false);
        setPendingAttachments([]);
        setFallbackMenu(null);
        setError(null);
        setPhase("chat");
      },
      openMedia: (url) => {
        window.open(url, "_blank", "noopener,noreferrer");
      },
      resize: (value) => {
        setHeight(Math.max(200, Math.min(value, 20000)));
      },
      openWidget: (options) => {
        postWidget({ type: "open", ...(options ?? {}) });
      },
      closeWidget: () => {
        postWidget({ type: "close" });
      },
    }),
    [
      anonymous,
      baseContext,
      ensureConversation,
      selectFallbackQuestion,
      loadFallbackMenu,
      pendingAttachments,
      platform,
      preview,
      template,
      uploadAttachment,
      removeAttachment,
      conversationId,
      postWidget,
      token,
      surface,
      allowAttachments,
      receiveMessages,
      authState.step,
      authState.challengeId,
      postAuth,
      startRegisteredConversation,
      startRegisteredConversationPreview,
      registeredLogout,
      account,
      profileRequest,
    ],
  );

  const loadData = useCallback(
    async <T,>(
      key: string,
      options?: { inputs?: Record<string, DataInputValue> },
    ): Promise<TemplateDataResult<T>> => {
      if (preview) {
        const eager = baseContext.resources.data?.[key];
        if (eager !== undefined) {
          return {
            status: "ok",
            data: eager as T,
            meta: {
              cached: true,
              generatedAt: new Date().toISOString(),
              revision: 0,
              truncated: false,
            },
          };
        }
        return {
          status: "error",
          code: "DATA_UNBOUND",
          message: "Aperçu : aucune donnée fournie pour cette ressource",
        };
      }
      try {
        const response = await fetch(`${platform}/data`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, contract: key, inputs: options?.inputs, surface }),
        });
        const json = (await response.json().catch(() => null)) as TemplateDataResult<T> | null;
        if (json !== null && (json.status === "ok" || json.status === "error")) return json;
        return { status: "error", code: "DATA_PROVIDER_ERROR", message: "Chargement impossible" };
      } catch {
        return { status: "error", code: "DATA_PROVIDER_ERROR", message: "Erreur réseau" };
      }
    },
    [baseContext.resources.data, platform, preview, surface, token],
  );

  useEffect(() => {
    if (
      phase !== "chat" ||
      conversationId === null ||
      baseContext.state.collectionForm === undefined
    ) {
      return;
    }
    void (async () => {
      try {
        const response = await fetch(`${platform}/collection`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId }),
        });
        const json = (await response.json().catch(() => null)) as {
          activeFicheKey?: string | null;
        } | null;
        if (response.ok && typeof json?.activeFicheKey === "string") {
          setCollectionActiveFicheKey(json.activeFicheKey);
        }
      } catch {
        // Best-effort : le premier formulaire reste sélectionnable.
      }
    })();
  }, [baseContext.state.collectionForm, conversationId, phase, platform]);

  useEffect(() => {
    if (!preview || previewStorageKey === undefined) return;
    try {
      window.sessionStorage.setItem(
        previewStorageKey,
        JSON.stringify({ phase, status, messages } satisfies StoredPreviewState),
      );
    } catch {
      // Stockage navigateur indisponible : l’aperçu reste fonctionnel.
    }
  }, [messages, phase, preview, previewStorageKey, status]);

  const liveContext = useMemo<LiveContext>(
    () => ({
      ...baseContext,
      // Neutralise aussi la galerie des anciens contextes standalone déjà sérialisés.
      resources: { ...baseContext.resources, media: { photos: [], liens: [] } },
      ...(editorActive ? { editor: { active: true } } : {}),
      state: {
        phase,
        status,
        activeConversationId: conversationId,
        messages,
        typing,
        ...(template.capabilities.includes("attachments") ? { pendingAttachments } : {}),
        privacyAccepted,
        ...(template.capabilities.includes("fallback") && fallbackMenu !== null
          ? { fallback: fallbackMenu }
          : {}),
        ...(generatedFiches.length === 0 ? {} : { generatedFiches }),
        ...(phase === "auth" || baseContext.state.phase === "auth" ? { auth: authState } : {}),
        ...(account === undefined ? {} : { account }),
        ...(baseContext.state.collectionForm === undefined
          ? {}
          : {
              collectionForm: {
                ...baseContext.state.collectionForm,
                ...(collectionActiveFicheKey === null
                  ? {}
                  : { activeFicheKey: collectionActiveFicheKey }),
              },
            }),
      },
      actions,
      data: { load: loadData },
      on: (event, cb) => {
        const set = listenersRef.current.get(event) ?? new Set<(payload: unknown) => void>();
        set.add(cb);
        listenersRef.current.set(event, set);
        return () => set.delete(cb);
      },
    }),
    [
      baseContext,
      conversationId,
      phase,
      status,
      messages,
      typing,
      privacyAccepted,
      fallbackMenu,
      pendingAttachments,
      collectionActiveFicheKey,
      generatedFiches,
      authState,
      account,
      actions,
      loadData,
      template.capabilities,
      editorActive,
    ],
  );

  const liveContextRef = useRef<LiveContext>(liveContext);

  const postIframeEditorState = useCallback((): void => {
    if (template.mode !== "iframe") return;
    const target = iframeRef.current?.contentWindow;
    if (target === null || target === undefined) return;
    target.postMessage(
      {
        __onirtech: 1,
        type: "editor",
        command: "set-active",
        active: editorActive,
        selectedRegion,
      },
      "*",
    );
  }, [editorActive, selectedRegion, template.mode]);

  const dispatchAction = useCallback(
    (action: TemplateAction): void => {
      if (editorActive && EDITOR_BLOCKED_ACTIONS.has(action.action)) return;
      switch (action.action) {
        case "ready":
          if (template.mode === "iframe") {
            const context = {
              ...liveContextRef.current,
              actions: undefined,
              on: undefined,
              data: undefined,
            };
            iframeRef.current?.contentWindow?.postMessage(
              { __onirtech: 1, type: "init", context },
              "*",
            );
            if (editorActive) {
              iframeRef.current?.contentWindow?.postMessage(
                {
                  __onirtech: 1,
                  type: "editor",
                  command: "set-active",
                  active: true,
                  selectedRegion,
                },
                "*",
              );
            }
          }
          break;
        case "submitIdentity":
          actions.submitIdentity(action.payload);
          break;
        case "registerAppUser":
          void actions.registerAppUser(action.payload).catch(() => undefined);
          break;
        case "loginAppUser":
          void actions.loginAppUser(action.payload).catch(() => undefined);
          break;
        case "resendAuthOtp":
          void actions.resendAuthOtp(action.payload).catch(() => undefined);
          break;
        case "verifyAuthOtp":
          void actions.verifyAuthOtp(action.payload).catch(() => undefined);
          break;
        case "logoutAppUser":
          void actions.logoutAppUser().catch(() => undefined);
          break;
        case "openAccountSecurity":
          actions.openAccountSecurity();
          break;
        case "openAccountProfile":
          actions.openAccountProfile();
          break;
        case "loadAccountProfile":
        case "updateAccountProfile": {
          const target = iframeRef.current?.contentWindow;
          const requestId = action.payload.requestId;
          const pending =
            action.action === "loadAccountProfile"
              ? actions.loadAccountProfile()
              : actions.updateAccountProfile(action.payload.patch);
          void pending.then((result) => {
            if (target && iframeRef.current?.contentWindow === target) {
              target.postMessage(
                { __onirtech: 1, type: "profileResult", payload: { requestId, result } },
                "*",
              );
            }
          });
          break;
        }
        case "requestOtp":
          void actions.requestOtp(action.payload).then(
            (challenge) => {
              iframeRef.current?.contentWindow?.postMessage(
                { __onirtech: 1, type: "otpChallenge", payload: challenge },
                "*",
              );
            },
            (error: unknown) => {
              iframeRef.current?.contentWindow?.postMessage(
                {
                  __onirtech: 1,
                  type: "otpError",
                  payload: { message: error instanceof Error ? error.message : "Erreur OTP" },
                },
                "*",
              );
            },
          );
          break;
        case "verifyOtp":
          void actions.verifyOtp(action.payload).catch((error: unknown) => {
            iframeRef.current?.contentWindow?.postMessage(
              {
                __onirtech: 1,
                type: "otpError",
                payload: { message: error instanceof Error ? error.message : "Erreur OTP" },
              },
              "*",
            );
          });
          break;
        case "sendMessage":
          actions.sendMessage(action.payload.content, action.payload.attachmentIds);
          break;
        case "attachFile":
          void actions.attachFile(
            action.payload.fieldName,
            new File([action.payload.data], action.payload.name, {
              type: action.payload.mime,
            }),
          );
          break;
        case "removeAttachment":
          void actions.removeAttachment(action.payload.attachmentId);
          break;
        case "acceptPrivacy":
          void actions.acceptPrivacy(action.payload.accepted);
          break;
        case "finish":
          actions.finish();
          break;
        case "selectFallback":
          actions.selectFallback(action.payload.questionId);
          break;
        case "openCollectionForm":
          actions.openCollectionForm(action.payload);
          break;
        case "submitCollection":
          void actions.submitCollection(action.payload);
          break;
        case "submitFiche":
          void actions.submitFiche(action.payload).then((result) => {
            const requestId = "requestId" in action.payload ? action.payload.requestId : undefined;
            if (requestId !== undefined && requestId !== "") {
              iframeRef.current?.contentWindow?.postMessage(
                { __onirtech: 1, type: "ficheResult", payload: { requestId, result } },
                "*",
              );
            }
          });
          break;
        case "openMedia":
          actions.openMedia(action.payload.url);
          break;
        case "resize":
          actions.resize(action.payload.height);
          break;
        case "openWidget":
          actions.openWidget(action.payload);
          break;
        case "closeWidget":
          actions.closeWidget();
          break;
        case "request":
          void actions.request(action.payload.capability).then((value) => emit("resources", value));
          break;
        case "loadData":
          void loadData(
            action.payload.contract,
            action.payload.inputs === undefined ? undefined : { inputs: action.payload.inputs },
          ).then((result) => {
            iframeRef.current?.contentWindow?.postMessage(
              {
                __onirtech: 1,
                type: "dataResult",
                payload: { requestId: action.payload.requestId, result },
              },
              "*",
            );
          });
          break;
      }
    },
    [actions, emit, editorActive, loadData, selectedRegion, template.mode],
  );

  // Notifie les abonnés + met à jour l'élément à chaque changement de contexte.
  useEffect(() => {
    liveContextRef.current = liveContext;
    emit("state", liveContext.state);
    const el = elementRef.current;
    if (el !== null) {
      (el as HTMLElement & { onirtechContext?: LiveContext }).onirtechContext = liveContext;
    }
  }, [liveContext, emit]);

  // Inspection Web Component : outline de survol/sélection, sans modifier le template.
  useEffect(() => {
    if (!editorActive || elementMounted === 0 || template.mode !== "web-component") return;
    const element = elementRef.current;
    if (element === null) return;
    const root = inspectRoot(element);
    if (root === null) return;

    const onPointerOver = (event: Event): void => {
      const region = findInspectRegion(event);
      setHoveredRegion(region);
      onRegionHover?.(region);
    };
    const onClick = (event: Event): void => {
      const region = findInspectRegion(event);
      if (region === null) return;
      event.preventDefault();
      event.stopPropagation();
      setHoveredRegion(region);
      onRegionSelect?.(region);
    };

    root.addEventListener("pointerover", onPointerOver, true);
    root.addEventListener("click", onClick, true);
    return () => {
      root.removeEventListener("pointerover", onPointerOver, true);
      root.removeEventListener("click", onClick, true);
      clearInspectStyles(root);
      setHoveredRegion(null);
    };
  }, [editorActive, elementMounted, onRegionHover, onRegionSelect, template.mode]);

  useEffect(() => {
    if (!editorActive || elementMounted === 0 || template.mode !== "web-component") return;
    void liveContext;
    const element = elementRef.current;
    if (element === null) return;
    const root = inspectRoot(element);
    if (root === null) return;
    applyInspectStyles(root, hoveredRegion, selectedRegion);
  }, [editorActive, elementMounted, hoveredRegion, liveContext, selectedRegion, template.mode]);

  useEffect(() => {
    postIframeEditorState();
  }, [postIframeEditorState]);

  // Transport Web Component : charge le bundle (SRI) et monte le Custom Element.
  useEffect(() => {
    if (template.mode !== "web-component" || template.element === null) return;
    const elementName = template.element;
    let cancelled = false;
    const attach = (): void => {
      if (cancelled) return;
      const el = document.createElement(elementName);
      elementRef.current = el;
      // Connecter l'élément AVANT d'injecter le contexte (le template se construit
      // dans connectedCallback ; injecter avant casse les templates à refs).
      mountRef.current?.replaceChildren(el);
      mountRef.current?.setAttribute("data-onirtech-ready", "1");
      (el as HTMLElement & { onirtechContext?: LiveContext }).onirtechContext =
        liveContextRef.current;
      setElementMounted((value) => value + 1);
    };
    if (customElements.get(elementName)) {
      attach();
    } else {
      const script = document.createElement("script");
      script.type = "module";
      script.src = template.entryUrl;
      script.onload = () => {
        void customElements.whenDefined(elementName).then(attach);
      };
      script.onerror = () => setError("Template indisponible");
      document.head.appendChild(script);
    }
    return () => {
      cancelled = true;
      elementRef.current = null;
    };
  }, [template.mode, template.element, template.entryUrl]);

  // Transport iframe : réception des actions + envoi du contexte.
  useEffect(() => {
    if (template.mode !== "iframe") return;
    const onMessage = (event: MessageEvent): void => {
      if (iframeRef.current === null || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (data === null || typeof data !== "object" || data.__onirtech !== 1) return;
      if (data.type === "editor" && editorActive) {
        const regionId = typeof data.regionId === "string" ? data.regionId : null;
        if (data.event === "hover") {
          setHoveredRegion(regionId);
          onRegionHover?.(regionId);
        } else if (data.event === "select" && regionId !== null) {
          setHoveredRegion(regionId);
          onRegionSelect?.(regionId);
        }
        return;
      }
      const parsed = parseTemplateAction(data);
      if (parsed.ok) dispatchAction(parsed.value);
      else if (data.action === "loadAccountProfile" || data.action === "updateAccountProfile") {
        const payload = data.payload as { requestId?: unknown } | undefined;
        if (typeof payload?.requestId === "string" && payload.requestId.length <= 120) {
          iframeRef.current?.contentWindow?.postMessage(
            {
              __onirtech: 1,
              type: "profileResult",
              payload: {
                requestId: payload.requestId,
                result: accountProfileError("PROFILE_INVALID", "Profil invalide"),
              },
            },
            "*",
          );
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [editorActive, onRegionHover, onRegionSelect, template.mode, dispatchAction]);

  useEffect(() => {
    if (template.mode !== "iframe") return;
    const context = { ...liveContext, actions: undefined, on: undefined, data: undefined };
    iframeRef.current?.contentWindow?.postMessage({ __onirtech: 1, type: "init", context }, "*");
  }, [template.mode, liveContext]);

  const previewAccountGate =
    preview && account !== undefined && !editorActive ? (
      <div className="registered-account-controls">
        <span>Aperçu simulé — ne saisissez aucun identifiant réel.</span>
        {!account.authenticated &&
        (template.mode === "iframe" || !template.identificationModes?.includes("registered")) ? (
          <button
            type="button"
            className="btn ghost small"
            onClick={() => void startRegisteredConversationPreview()}
          >
            Simuler une connexion
          </button>
        ) : null}
      </div>
    ) : null;
  const fallbackLogout =
    account?.authenticated === true && !template.capabilities.includes("account");
  const fallbackProfile = account?.authenticated === true && !supportsProfile && !editorActive;
  const fallbackSecurity = account?.authenticated === true && !supportsSecurity && !editorActive;
  const accountControl =
    fallbackLogout || fallbackProfile || fallbackSecurity ? (
      <>
        {fallbackLogout ? <RegisteredLogoutButton logout={actions.logoutAppUser} /> : null}
        {fallbackProfile ? <RegisteredProfileButton open={() => setProfileOpen(true)} /> : null}
        {fallbackSecurity ? <RegisteredSecurityButton open={() => setSecurityOpen(true)} /> : null}
      </>
    ) : null;
  const profileDialog =
    profileOpen && account?.authenticated === true && !editorActive ? (
      <RegisteredProfileDialog request={profileRequest} close={() => setProfileOpen(false)} />
    ) : null;

  const securityDialog =
    securityOpen && account?.authenticated === true && !editorActive ? (
      <RegisteredSecurityDialog
        request={(change) =>
          preview
            ? Promise.resolve({ status: "ok" as const })
            : requestAccountPassword(`${authBaseUrl}/password`, token, change)
        }
        twoFactorEndpoint={`${authBaseUrl}/two-factor/preference`}
        token={token}
        preview={preview}
        close={() => setSecurityOpen(false)}
        reauthenticate={async () => {
          setSecurityOpen(false);
          await actions.logoutAppUser();
        }}
      />
    ) : null;
  if (template.mode === "iframe") {
    return (
      <>
        {previewAccountGate}
        {accountControl}
        {profileDialog}
        {securityDialog}
        <div
          className={
            accountControl === null ? "template-host" : "template-host account-fallback-host"
          }
        >
          {fallbackMenu !== null && !template.capabilities.includes("fallback") ? (
            <FallbackPanel menu={fallbackMenu} onSelect={(id) => void selectFallbackQuestion(id)} />
          ) : null}
          {error !== null ? <p className="alert error">{error}</p> : null}
          <iframe
            ref={iframeRef}
            className="template-frame"
            title="Template de discussion"
            sandbox="allow-scripts allow-forms"
            src={template.frameUrl ?? template.entryUrl}
            onLoad={() => iframeRef.current?.setAttribute("data-onirtech-ready", "1")}
            style={{
              width: "100%",
              height:
                surface === "page" ? (accountControl === null ? "100dvh" : "100%") : `${height}px`,
              border: 0,
            }}
          />
        </div>
      </>
    );
  }

  return (
    <>
      {previewAccountGate}
      {accountControl}
      {profileDialog}
      {securityDialog}
      <div
        className={
          accountControl === null ? "template-host" : "template-host account-fallback-host"
        }
        ref={mountRef}
      >
        {fallbackMenu !== null && !template.capabilities.includes("fallback") ? (
          <FallbackPanel menu={fallbackMenu} onSelect={(id) => void selectFallbackQuestion(id)} />
        ) : null}
        {error !== null ? <p className="alert error">{error}</p> : null}
      </div>
    </>
  );
}
