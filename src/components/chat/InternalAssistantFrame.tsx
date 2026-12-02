"use client";

import { type ReactNode, useState } from "react";
import { NewBadge } from "@/components/ui/NewBadge";

export type InternalConversationItem = {
  id: string;
  statut: "en_cours" | "finalisee";
  lastMessageAt: string | null;
  createdAt: string;
  ownerName: string;
};

function formatDate(value: string | null): string {
  if (value === null) return "Aucun message";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** Coquille d'un assistant interne : en-tête, panneau conversations, chat. */
export function InternalAssistantFrame({
  linkId,
  label,
  conversations,
  activeConversationId,
  showOwner,
  children,
}: {
  linkId: string;
  label: string;
  conversations: InternalConversationItem[];
  activeConversationId: string;
  showOwner: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="assistant-internal-page">
      <header className="assistant-internal-header">
        <div>
          <span className="eyebrow">
            Assistant interne <NewBadge />
          </span>
          <h1>{label}</h1>
        </div>
        <div className="assistant-internal-actions">
          <span className="badge badge-soft">Accès organisation</span>
          <button
            type="button"
            className="btn ghost small"
            aria-expanded={open}
            aria-controls="internal-conversations-panel"
            onClick={() => setOpen(true)}
          >
            Conversations
            <span className="badge muted" aria-hidden="true">
              {conversations.length}
            </span>
          </button>
        </div>
      </header>

      <div className="assistant-internal-chat">{children}</div>

      {open ? (
        <>
          <button
            type="button"
            className="internal-panel-backdrop"
            aria-label="Fermer les conversations"
            onClick={() => setOpen(false)}
          />
          <aside
            className="internal-conversations-panel"
            id="internal-conversations-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="internal-conversations-title"
          >
            <header className="internal-panel-head">
              <div>
                <span className="eyebrow">
                  Cet assistant <NewBadge />
                </span>
                <h2 id="internal-conversations-title">Conversations</h2>
              </div>
              <button
                type="button"
                className="btn ghost small"
                aria-label="Fermer les conversations"
                onClick={() => setOpen(false)}
              >
                Fermer
              </button>
            </header>
            {conversations.length === 0 ? (
              <p className="hint">Aucune conversation pour cet assistant.</p>
            ) : (
              <ul className="internal-panel-list">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <a
                      href={`/assistants/${linkId}?conversation=${conversation.id}`}
                      className={`internal-panel-item${
                        conversation.id === activeConversationId ? " is-active" : ""
                      }`}
                      aria-current={conversation.id === activeConversationId ? "page" : undefined}
                    >
                      <span>
                        <strong>{showOwner ? conversation.ownerName : "Ma conversation"}</strong>
                        <span className="hint">
                          {formatDate(conversation.lastMessageAt ?? conversation.createdAt)}
                        </span>
                      </span>
                      <span
                        className={conversation.statut === "finalisee" ? "badge muted" : "badge"}
                      >
                        {conversation.statut === "finalisee" ? "Terminée" : "En cours"}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </>
      ) : null}
    </div>
  );
}
