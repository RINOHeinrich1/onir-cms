"use client";

import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { PROJECT_ORIENTATIONS, type ProjectOrientation } from "./project-orientation";

function SparklesIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3l1.3 4.2L17.5 8.5l-4.2 1.3L12 14l-1.3-4.2L6.5 8.5l4.2-1.3L12 3z" />
      <path d="M18.5 14l.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8.8-2.4z" />
    </svg>
  );
}

function SlidersIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h7M15 7h5M4 17h5M13 17h7" />
      <circle cx="13" cy="7" r="2" />
      <circle cx="11" cy="17" r="2" />
    </svg>
  );
}

function ImportIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4" />
    </svg>
  );
}

function OrientationIcon({ orientation }: { orientation: ProjectOrientation }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {orientation === "assistant" ? (
        <path d="M4 4h16v12H9l-5 4V4zM8 9h8M8 12h5" />
      ) : orientation === "website" ? (
        <path d="M3 4h18v16H3zM3 8h18M7 12h4v4H7zM14 12h4M14 16h4" />
      ) : (
        <path d="M4 4v16h16M8 16v-4M12 16V8M16 16v-6M20 16V5" />
      )}
    </svg>
  );
}

export function NewProjectChoiceModal({
  onClose,
  onAi,
  onManual,
  onImport,
}: {
  onClose: () => void;
  onAi: () => void;
  onManual: (orientation: ProjectOrientation | null) => void;
  /** Absent si l'acteur ne dispose pas des permissions d'importation du projet. */
  onImport?: () => void;
}) {
  const [choosingOrientation, setChoosingOrientation] = useState(false);
  const visitedOrientation = useRef(false);
  const manualButton = useRef<HTMLButtonElement>(null);
  const firstOrientation = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (choosingOrientation) firstOrientation.current?.focus();
    else if (visitedOrientation.current) manualButton.current?.focus();
  }, [choosingOrientation]);

  return (
    <Modal
      title={choosingOrientation ? "Quel est votre besoin ?" : "Créer un projet"}
      onClose={onClose}
      dialogClassName="new-chatbot-choice-modal"
      bodyClassName="new-chatbot-choice-body"
    >
      {choosingOrientation ? (
        <>
          <div className="new-chatbot-choice-grid">
            {PROJECT_ORIENTATIONS.map((orientation, index) => (
              <button
                key={orientation.id}
                ref={index === 0 ? firstOrientation : undefined}
                type="button"
                className="new-chatbot-choice"
                onClick={() => onManual(orientation.id)}
              >
                <span className="new-chatbot-choice-icon">
                  <OrientationIcon orientation={orientation.id} />
                </span>
                <span>
                  <strong>{orientation.label}</strong>
                  <small>{orientation.description}</small>
                </span>
              </button>
            ))}
          </div>
          <div className="project-orientation-actions">
            <button
              type="button"
              className="btn ghost"
              onClick={() => setChoosingOrientation(false)}
            >
              Retour
            </button>
            <button type="button" className="btn ghost" onClick={() => onManual(null)}>
              Partir librement
            </button>
          </div>
        </>
      ) : (
        <div className="new-chatbot-choice-grid">
          <button type="button" className="new-chatbot-choice" onClick={onAi}>
            <span className="new-chatbot-choice-icon">
              <SparklesIcon />
            </span>
            <span>
              <strong>Créer avec l’IA</strong>
              <small>
                Décrivez votre besoin. L’IA prépare un assistant, un site dynamique, un espace de
                suivi ou un projet hybride.
              </small>
            </span>
          </button>
          {onImport !== undefined ? (
            <button type="button" className="new-chatbot-choice" onClick={onImport}>
              <span className="new-chatbot-choice-icon">
                <ImportIcon />
              </span>
              <span>
                <strong>Réutiliser un projet</strong>
                <small>Importez un projet existant depuis un fichier.</small>
              </span>
            </button>
          ) : null}
          <button
            ref={manualButton}
            type="button"
            className="new-chatbot-choice"
            onClick={() => {
              visitedOrientation.current = true;
              setChoosingOrientation(true);
            }}
          >
            <span className="new-chatbot-choice-icon">
              <SlidersIcon />
            </span>
            <span>
              <strong>Créer manuellement</strong>
              <small>Configurez votre projet étape par étape.</small>
            </span>
          </button>
        </div>
      )}
    </Modal>
  );
}
