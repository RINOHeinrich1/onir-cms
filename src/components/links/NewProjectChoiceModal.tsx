"use client";

import { Modal } from "@/components/ui/Modal";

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

export function NewProjectChoiceModal({
  onClose,
  onAi,
  onManual,
  onImport,
}: {
  onClose: () => void;
  onAi: () => void;
  onManual: () => void;
  /** Absent si l'acteur ne dispose pas des permissions d'importation du projet. */
  onImport?: () => void;
}) {
  return (
    <Modal
      title="Créer un projet"
      onClose={onClose}
      dialogClassName="new-chatbot-choice-modal"
      bodyClassName="new-chatbot-choice-body"
    >
      <div className="new-chatbot-choice-grid">
        <button type="button" className="new-chatbot-choice" onClick={onAi}>
          <span className="new-chatbot-choice-icon">
            <SparklesIcon />
          </span>
          <span>
            <strong>Créer avec l’IA</strong>
            <small>Décrivez votre besoin. L’IA vous aide à préparer un assistant.</small>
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
        <button type="button" className="new-chatbot-choice" onClick={onManual}>
          <span className="new-chatbot-choice-icon">
            <SlidersIcon />
          </span>
          <span>
            <strong>Créer manuellement</strong>
            <small>Configurez votre projet étape par étape.</small>
          </span>
        </button>
      </div>
    </Modal>
  );
}
