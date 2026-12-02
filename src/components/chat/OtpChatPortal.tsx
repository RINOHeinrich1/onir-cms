"use client";

import { useEffect, useState } from "react";
import { NewBadge } from "@/components/ui/NewBadge";
import type { TemplateFormField } from "@/domain/template-contract";
import { ChatWindow } from "./ChatWindow";
import { OtpGate } from "./OtpGate";
import type { ChatMessageDto } from "./types";

type HistoryItem = {
  id: string;
  assistantName: string;
  title: string;
  statut: "en_cours" | "finalisee";
  lastMessageAt: string | null;
  createdAt: string;
};

type StartedConversation = {
  conversationId: string;
  messages: ChatMessageDto[];
  readOnly: boolean;
};

function formatHistoryDate(value: string | null): string {
  if (value === null) return "Aucun message";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date inconnue";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/**
 * Portail OTP public : historique du visiteur vérifié, reprise d'une
 * conversation et démarrage d'une nouvelle discussion.
 */
export function OtpChatPortal({
  token,
  confidentialite,
  attachmentFields = [],
  canFinish = true,
}: {
  token: string;
  confidentialite: { texte: string; lien: string } | null;
  attachmentFields?: TemplateFormField[];
  canFinish?: boolean;
}) {
  const [started, setStarted] = useState<StartedConversation | null>(null);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [checking, setChecking] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/chat/history?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (response) => {
        if (cancelled) return;
        if (response.status === 401) {
          setHistory(null);
          return;
        }
        const json = (await response.json()) as {
          conversations?: HistoryItem[];
          error?: string;
        };
        if (!response.ok || !Array.isArray(json.conversations)) {
          throw new Error(json.error ?? "Historique indisponible");
        }
        setHistory(json.conversations);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Historique indisponible");
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function startNew(): Promise<void> {
    setPending("new");
    setError(null);
    try {
      const response = await fetch("/api/chat/history/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const json = (await response.json()) as {
        conversationId?: string;
        messages?: ChatMessageDto[];
        error?: string;
      };
      if (response.status === 401) {
        setHistory(null);
        return;
      }
      if (!response.ok || typeof json.conversationId !== "string") {
        throw new Error(json.error ?? "Démarrage de la discussion impossible");
      }
      setStarted({
        conversationId: json.conversationId,
        messages: json.messages ?? [],
        readOnly: false,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Démarrage impossible");
    } finally {
      setPending(null);
    }
  }

  async function openConversation(item: HistoryItem): Promise<void> {
    setPending(item.id);
    setError(null);
    try {
      const response = await fetch("/api/chat/history/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: item.id, token }),
      });
      const json = (await response.json()) as {
        conversationId?: string;
        statut?: "en_cours" | "finalisee";
        messages?: ChatMessageDto[];
        error?: string;
      };
      if (response.status === 401) {
        setHistory(null);
        return;
      }
      if (!response.ok || typeof json.conversationId !== "string") {
        throw new Error(json.error ?? "Ouverture de la conversation impossible");
      }
      setStarted({
        conversationId: json.conversationId,
        messages: json.messages ?? [],
        readOnly: json.statut === "finalisee",
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ouverture impossible");
    } finally {
      setPending(null);
    }
  }

  if (started !== null) {
    return (
      <ChatWindow
        conversationId={started.conversationId}
        initialMessages={started.messages}
        attachmentFields={attachmentFields}
        canFinish={canFinish}
        readOnly={started.readOnly}
      />
    );
  }

  if (checking) {
    return (
      <div className="chat-gate">
        <section className="card">
          <p className="hint">Chargement de vos conversations…</p>
        </section>
      </div>
    );
  }

  if (history === null) {
    return (
      <div className="chat-gate">
        <OtpGate
          token={token}
          confidentialite={confidentialite}
          onStarted={(conversationId, messages) =>
            setStarted({ conversationId, messages, readOnly: false })
          }
        />
      </div>
    );
  }

  return (
    <div className="chat-gate">
      <section className="card chat-history" aria-labelledby="chat-history-title">
        <header className="chat-history-head">
          <div>
            <h1 className="text-title" id="chat-history-title">
              Mes conversations <NewBadge />
            </h1>
            <p className="hint">Retrouvez vos échanges et reprenez une discussion.</p>
          </div>
          <button
            type="button"
            className="btn small"
            disabled={pending !== null}
            onClick={() => void startNew()}
          >
            {pending === "new" ? "Ouverture…" : "Nouvelle conversation"}
          </button>
        </header>

        {error !== null ? <p className="alert error">{error}</p> : null}

        {history.length === 0 ? (
          <div className="chat-history-empty">
            <p className="hint">Vous n’avez pas encore de conversation.</p>
            <button
              type="button"
              className="btn"
              disabled={pending !== null}
              onClick={() => void startNew()}
            >
              Démarrer une conversation
            </button>
          </div>
        ) : (
          <ul className="chat-history-list">
            {history.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="chat-history-item"
                  disabled={pending !== null}
                  onClick={() => void openConversation(item)}
                >
                  <span className="chat-history-item-main">
                    <strong>{item.assistantName || item.title}</strong>
                    <span className="chat-history-item-date">
                      {formatHistoryDate(item.lastMessageAt ?? item.createdAt)}
                    </span>
                  </span>
                  <span className="chat-history-item-meta">
                    <span className={item.statut === "finalisee" ? "badge muted" : "badge"}>
                      {item.statut === "finalisee" ? "Terminée" : "En cours"}
                    </span>
                    <span>
                      {pending === item.id
                        ? "Ouverture…"
                        : item.statut === "finalisee"
                          ? "Consulter"
                          : "Reprendre"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
