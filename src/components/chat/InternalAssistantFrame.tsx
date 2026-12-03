"use client";

import { useState } from "react";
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

/** Coquille d'un assistant interne : iframe template + sidebar conversations. */
export function InternalAssistantFrame({
  iframeSrc,
  linkId,
  title,
  conversations,
  activeConversationId,
  showOwner,
}: {
  iframeSrc: string;
  linkId: string;
  title: string;
  conversations: InternalConversationItem[];
  activeConversationId: string;
  showOwner: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="assistant-internal-page">
      <iframe className="assistant-embed-frame" src={iframeSrc} title={title} />

      <button
        type="button"
        className="assistant-conversations-trigger btn ghost small"
        aria-label="Ouvrir les conversations"
        title="Conversations"
        aria-expanded={open}
        aria-controls="internal-conversations-panel"
        onClick={() => setOpen(true)}
      >
        <svg
          className="assistant-conversations-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 6.5A3.5 3.5 0 0 1 7.5 3h9A3.5 3.5 0 0 1 20 6.5v6a3.5 3.5 0 0 1-3.5 3.5H10l-4.5 3v-3.2A3.5 3.5 0 0 1 4 12.5Z" />
          <path d="M8 8.5h8M8 11.5h5" />
        </svg>
        <span className="assistant-conversations-label">Conversations</span>
        <span className="badge muted assistant-conversations-count" aria-hidden="true">
          {conversations.length}
        </span>
      </button>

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
