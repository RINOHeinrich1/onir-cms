"use client";

import { createElement, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppAuthPortal } from "@/components/chat/AppAuthPortal";
import {
  type ApiChatMessage,
  fromApiMessage,
  TemplateHost,
} from "@/components/templates/TemplateHost";
import { ToastProvider } from "@/components/ui/ToastProvider";
import type { StandaloneRuntimeConfig } from "@/domain/standalone";
import type { TemplateMessage } from "@/domain/template-contract";
import "@/styles/tokens.css";
import "@/styles/motion.css";
import "@/styles/components.css";
import "@/styles/chat.css";
import "@/styles/standalone.css";

declare global {
  interface Window {
    __ONIR_STANDALONE_CONFIG__?: StandaloneRuntimeConfig;
  }
}

const root = document.getElementById("onir-standalone-root");
const config = window.__ONIR_STANDALONE_CONFIG__;

if (root === null) {
  throw new Error("Conteneur standalone introuvable");
}
if (config === undefined) {
  throw new Error("Configuration standalone absente");
}
if (config.version !== 1) {
  throw new Error(`Version de configuration standalone non supportée : ${String(config.version)}`);
}

type GateState = "checking" | "auth" | "chat" | "error";

function StandaloneRegisteredGate({ runtimeConfig }: { runtimeConfig: StandaloneRuntimeConfig }) {
  const [state, setState] = useState<GateState>("checking");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<TemplateMessage[]>([]);

  useEffect(() => {
    let cancelled = false;
    const run = async (): Promise<void> => {
      try {
        const sessionResponse = await fetch(
          `/api/app-auth/session?token=${encodeURIComponent(runtimeConfig.token)}`,
          { credentials: "include", cache: "no-store" },
        );
        const sessionJson = (await sessionResponse.json().catch(() => ({}))) as {
          authenticated?: boolean;
        };
        if (!sessionResponse.ok || sessionJson.authenticated !== true) {
          if (!cancelled) setState("auth");
          return;
        }
        const startResponse = await fetch("/api/chat/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            token: runtimeConfig.token,
            loadedAt: Date.now() - 5000,
            consentement: true,
          }),
        });
        const startJson = (await startResponse.json().catch(() => ({}))) as {
          conversationId?: string;
          messages?: ApiChatMessage[];
          error?: string;
        };
        if (!startResponse.ok || typeof startJson.conversationId !== "string") {
          if (!cancelled)
            setState(
              startResponse.status === 401 || startResponse.status === 403 ? "auth" : "error",
            );
          return;
        }
        if (!cancelled) {
          setConversationId(startJson.conversationId);
          setMessages(
            Array.isArray(startJson.messages)
              ? startJson.messages.map((message) =>
                  fromApiMessage(
                    message,
                    runtimeConfig.template.capabilities.includes("attachments"),
                  ),
                )
              : [],
          );
          setState("chat");
        }
      } catch {
        if (!cancelled) setState("auth");
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [runtimeConfig.token, runtimeConfig.template.capabilities]);

  if (state === "checking") {
    return <p className="hint">Chargement…</p>;
  }
  if (state === "auth") {
    if (
      runtimeConfig.template.mode === "web-component" &&
      runtimeConfig.template.identificationModes?.includes("registered") === true
    ) {
      return (
        <ToastProvider>
          <TemplateHost
            token={runtimeConfig.token}
            template={runtimeConfig.template}
            baseContext={runtimeConfig.context}
            conversationId={null}
            initialMessages={[]}
            platform={runtimeConfig.chatApiBaseUrl}
          />
        </ToastProvider>
      );
    }
    return (
      <AppAuthPortal
        token={runtimeConfig.token}
        title={
          runtimeConfig.context.link.label.trim() === ""
            ? "Espace utilisateur"
            : runtimeConfig.context.link.label.trim()
        }
        consent={runtimeConfig.context.consent}
      />
    );
  }
  if (state === "error") {
    return <p className="alert error">Impossible de démarrer la discussion.</p>;
  }
  return createElement(
    ToastProvider,
    null,
    createElement(TemplateHost, {
      token: runtimeConfig.token,
      template: runtimeConfig.template,
      baseContext: {
        ...runtimeConfig.context,
        state: {
          ...runtimeConfig.context.state,
          phase: "chat",
          account: { mode: "registered", authenticated: true },
          messages,
          activeConversationId: conversationId,
        },
      },
      conversationId: conversationId ?? runtimeConfig.conversationId,
      initialMessages: messages,
      anonymous: false,
      platform: runtimeConfig.chatApiBaseUrl,
    }),
  );
}

const isRegistered = config.context.state.phase === "auth";

createRoot(root).render(
  isRegistered
    ? createElement(StandaloneRegisteredGate, { runtimeConfig: config })
    : createElement(
        ToastProvider,
        null,
        createElement(TemplateHost, {
          token: config.token,
          template: config.template,
          baseContext: config.context,
          conversationId: config.conversationId,
          initialMessages: config.initialMessages,
          anonymous: config.anonymous,
          platform: config.chatApiBaseUrl,
        }),
      ),
);
