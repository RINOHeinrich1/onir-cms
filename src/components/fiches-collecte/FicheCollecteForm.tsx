"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { ChatLinkPicker } from "@/components/links/ChatLinkPicker";
import { type ChatLinkOption, loadChatLinkOptions } from "@/components/ui/chat-link-options";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { UiSelect } from "@/components/ui/UiSelect";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_FILES,
  type AttachmentMime,
} from "@/domain/entities/attachment";
import {
  isFicheReferenceFieldType,
  TEMPLATE_FIELD_TYPES,
  type TemplateFieldType,
} from "@/domain/entities/chat-template";
import type { FicheStatusDefinition } from "@/domain/entities/fiche-status";
import { FILE_FORMATS, type FileFormatGroup, fileMimesForGroup } from "@/domain/file-formats";
import type { FicheCollecteDto } from "./types";

type StatusDraft = FicheStatusDefinition;

type FieldDraft = {
  id: string;
  name: string;
  label: string;
  type: TemplateFieldType;
  required: boolean;
  options: string;
  example: string;
  unit: string;
  ficheKey: string;
  accept: AttachmentMime[];
  customExtensions: string;
  maxFiles: number;
  maxBytes: number;
  defaultPolicyKind: "" | "literal" | "now" | "today" | "uuid" | "autoIncrement";
  defaultValue: string;
  autoUpdate: boolean;
};

// Conserver les formats initiaux historiques ; aucune extension implicite des droits.
const DEFAULT_FILE_ACCEPT: AttachmentMime[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
];
const FORMAT_GROUPS: { key: FileFormatGroup; label: string }[] = [
  { key: "image", label: "Images" },
  { key: "document", label: "Documents" },
  { key: "audio", label: "Audio" },
  { key: "video", label: "Vidéo" },
];

const FIELD_TYPE_OPTIONS: { value: TemplateFieldType; label: string }[] = [
  ...TEMPLATE_FIELD_TYPES.map((type) => ({
    value: type,
    label: type === "integer" ? "Entier" : type === "datetime" ? "Date et heure" : type,
  })),
  { value: "fiche", label: "Fiche liée (1..1)" },
  { value: "tableau_de_fiches", label: "Tableau de fiches (1..n)" },
];

type Draft = {
  key: string;
  label: string;
  description: string;
  intent: string;
  renderTemplate: string;
  instructions: string;
  fields: FieldDraft[];
  statuses: StatusDraft[];
  defaultScopeMode: "global" | "restricted" | "none";
  defaultChatLinkIds: string[];
  ownershipPolicy: "shared" | "owner";
};

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `field-${Math.random().toString(36).slice(2)}`;
}

function draftFromFiche(fiche: FicheCollecteDto | null): Draft {
  if (fiche === null) {
    return {
      key: "",
      label: "",
      description: "",
      intent: "",
      renderTemplate: "# {{contact}}\n",
      instructions: "",
      fields: [
        {
          id: newId(),
          name: "created_at",
          label: "Créé le",
          type: "datetime",
          required: false,
          options: "",
          example: "",
          unit: "",
          ficheKey: "",
          accept: [...DEFAULT_FILE_ACCEPT],
          customExtensions: "",
          maxFiles: 1,
          maxBytes: ATTACHMENT_MAX_BYTES,
          defaultPolicyKind: "now",
          defaultValue: "",
          autoUpdate: false,
        },
        {
          id: newId(),
          name: "updated_at",
          label: "Mis à jour le",
          type: "datetime",
          required: false,
          options: "",
          example: "",
          unit: "",
          ficheKey: "",
          accept: [...DEFAULT_FILE_ACCEPT],
          customExtensions: "",
          maxFiles: 1,
          maxBytes: ATTACHMENT_MAX_BYTES,
          defaultPolicyKind: "now",
          defaultValue: "",
          autoUpdate: true,
        },
        {
          id: newId(),
          name: "",
          label: "Contact",
          type: "text",
          required: true,
          options: "",
          example: "",
          unit: "",
          ficheKey: "",
          accept: [...DEFAULT_FILE_ACCEPT],
          customExtensions: "",
          maxFiles: 1,
          maxBytes: ATTACHMENT_MAX_BYTES,
          defaultPolicyKind: "",
          defaultValue: "",
          autoUpdate: false,
        },
      ],
      statuses: [],
      ownershipPolicy: "shared",
      defaultScopeMode: "global",
      defaultChatLinkIds: [],
    };
  }
  return {
    key: fiche.key,
    label: fiche.label,
    description: fiche.description,
    intent: fiche.intent,
    renderTemplate: fiche.renderTemplate,
    instructions: fiche.instructions,
    statuses: fiche.statuses,
    ownershipPolicy: fiche.ownershipPolicy ?? "shared",
    defaultScopeMode: fiche.defaultScopeMode ?? "global",
    defaultChatLinkIds: fiche.defaultChatLinkIds ?? [],
    fields: fiche.fields.map((field) => ({
      id: newId(),
      name: field.name,
      label: field.label,
      type: field.type,
      required: field.required,
      options: field.options?.join(", ") ?? "",
      example: field.example ?? "",
      unit: field.unit ?? "",
      ficheKey: field.ficheKey ?? "",
      accept: field.file === undefined ? [...DEFAULT_FILE_ACCEPT] : [...field.file.accept],
      customExtensions: field.file?.customExtensions?.join(", ") ?? "",
      maxFiles: Math.max(1, Math.min(ATTACHMENT_MAX_FILES, field.file?.maxFiles ?? 1)),
      maxBytes: Math.max(
        1,
        Math.min(ATTACHMENT_MAX_BYTES, field.file?.maxBytes ?? ATTACHMENT_MAX_BYTES),
      ),
      defaultPolicyKind: field.defaultPolicy?.kind ?? "",
      defaultValue:
        field.defaultPolicy?.kind === "literal"
          ? Array.isArray(field.defaultPolicy.value)
            ? field.defaultPolicy.value.join(", ")
            : String(field.defaultPolicy.value)
          : "",
      autoUpdate: field.autoUpdate === true,
    })),
  };
}

function slugifyStatusKey(label: string): string {
  const normalized = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return normalized === "" ? "statut" : normalized;
}

function slugifyFieldName(label: string): string {
  const normalized = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return normalized === "" ? "champ" : normalized;
}

function payload(draft: Draft): Record<string, unknown> {
  const used = new Set<string>();
  const fields = draft.fields
    .filter((field) => field.label.trim() !== "")
    .map((field) => {
      const base = slugifyFieldName(field.label);
      let name = field.name.trim() === "" ? base : field.name.trim();
      let suffix = 2;
      while (used.has(name)) {
        name = `${base}_${suffix}`;
        suffix += 1;
      }
      used.add(name);
      const options = field.options
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry !== "");
      return {
        name,
        label: field.label.trim(),
        type: field.type,
        required: field.required,
        ...((field.type === "select" || field.type === "multi") && options.length > 0
          ? { options }
          : {}),
        ...(field.example.trim() === "" ? {} : { example: field.example.trim() }),
        ...(field.type === "number" && field.unit.trim() !== "" ? { unit: field.unit.trim() } : {}),
        ...(isFicheReferenceFieldType(field.type) ? { ficheKey: field.ficheKey.trim() } : {}),
        ...(field.defaultPolicyKind === ""
          ? {}
          : {
              defaultPolicy:
                field.defaultPolicyKind === "literal"
                  ? {
                      kind: "literal" as const,
                      value:
                        field.type === "number" || field.type === "integer"
                          ? Number(field.defaultValue)
                          : field.type === "multi"
                            ? field.defaultValue
                                .split(",")
                                .map((entry) => entry.trim())
                                .filter(Boolean)
                            : field.defaultValue,
                    }
                  : { kind: field.defaultPolicyKind },
              applyOn: field.autoUpdate ? ("create_and_update" as const) : ("create" as const),
              ...(field.autoUpdate ? { autoUpdate: true } : {}),
            }),
        ...(field.type === "file"
          ? {
              file: {
                accept: field.accept,
                ...(field.customExtensions.trim() === ""
                  ? {}
                  : {
                      customExtensions: field.customExtensions
                        .split(",")
                        .map((value) => value.trim())
                        .filter(Boolean),
                    }),
                maxFiles: field.maxFiles,
                maxBytes: field.maxBytes,
              },
            }
          : {}),
      };
    });
  const renderTemplate =
    `# ${draft.label.trim() === "" ? "Modèle de fiches" : draft.label.trim()}\n\n` +
    (fields.length === 0
      ? ""
      : fields.map((field) => `- **${field.label}** : {{${field.name}}}`).join("\n")) +
    "\n";
  return {
    ownershipPolicy: draft.ownershipPolicy,
    key: draft.key.trim(),
    label: draft.label.trim(),
    description: draft.description.trim(),
    intent: draft.intent.trim(),
    renderTemplate,
    instructions: draft.instructions.trim(),
    fields,
    statuses: draft.statuses.map((status) => ({
      key: status.key.trim(),
      label: status.label.trim(),
      order: status.order,
      ...(status.color?.trim() ? { color: status.color.trim() } : {}),
      isDefault: status.isDefault,
      archivedAt: status.archivedAt,
      updatedAt: new Date().toISOString(),
    })),
  };
}

/** Création / édition d'un modèle de fiches réutilisable (ADR-0049). */
export function FicheCollecteForm({
  fiche,
  onSaved,
  onCancel,
}: {
  fiche: FicheCollecteDto | null;
  onSaved?: (fiche: FicheCollecteDto) => void;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(() => draftFromFiche(fiche));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availableFiches, setAvailableFiches] = useState<FicheCollecteDto[]>([]);
  const [chatLinks, setChatLinks] = useState<ChatLinkOption[]>([]);
  useToastOnMessage(error);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/fiches-collecte", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((json: { fiches?: FicheCollecteDto[] } | null) => {
        if (!cancelled && Array.isArray(json?.fiches)) setAvailableFiches(json.fiches);
      })
      .catch(() => undefined);
    void loadChatLinkOptions()
      .then((options) => {
        if (!cancelled) setChatLinks(options);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const updateStatus = (index: number, patch: Partial<StatusDraft>): void => {
    setDraft((current) => ({
      ...current,
      statuses: current.statuses.map((status, position) =>
        position === index ? { ...status, ...patch } : status,
      ),
    }));
  };

  const setDefaultStatus = (index: number): void => {
    setDraft((current) => ({
      ...current,
      statuses: current.statuses.map((status, position) => ({
        ...status,
        isDefault: position === index,
      })),
    }));
  };

  const updateField = (index: number, patch: Partial<FieldDraft>): void => {
    setDraft((current) => ({
      ...current,
      fields: current.fields.map((field, position) =>
        position === index ? { ...field, ...patch } : field,
      ),
    }));
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const response = await fetch(
        fiche === null ? "/api/fiches-collecte" : `/api/fiches-collecte/${fiche.id}`,
        {
          method: fiche === null ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload(draft)),
        },
      );
      const json = (await response.json()) as { fiche?: FicheCollecteDto; error?: string };
      if (!response.ok || json.fiche === undefined) {
        setError(json.error ?? "Enregistrement impossible");
        return;
      }
      const scopeResponse = await fetch(`/api/fiches-collecte/${json.fiche.id}/default-scope`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scopeMode: draft.defaultScopeMode,
          chatLinkIds: draft.defaultScopeMode === "restricted" ? draft.defaultChatLinkIds : [],
        }),
      });
      if (!scopeResponse.ok) {
        const scopeJson = (await scopeResponse.json()) as { error?: string };
        setError(scopeJson.error ?? "Permission par défaut non enregistrée");
        return;
      }
      toast.success(fiche === null ? "Fiche créée." : "Nouvelle version créée.");
      if (onSaved !== undefined) {
        onSaved(json.fiche);
        return;
      }
      router.push(`/donnees/${encodeURIComponent(json.fiche.key)}`);
      router.refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      {error !== null ? <p className="alert error">{error}</p> : null}

      {fiche !== null ? (
        <p className="hint">
          Version courante : v{fiche.version}. Enregistrer crée une nouvelle version immuable.
        </p>
      ) : null}

      <label className="field">
        Libellé *
        <input
          type="text"
          value={draft.label}
          maxLength={160}
          onChange={(event) => setDraft({ ...draft, label: event.target.value })}
          placeholder="Demande d'hôtel"
          required
        />
      </label>

      <label className="field">
        Description
        <input
          type="text"
          value={draft.description}
          onChange={(event) => setDraft({ ...draft, description: event.target.value })}
        />
      </label>

      <label className="field">
        Intention
        <input
          type="text"
          value={draft.intent}
          onChange={(event) => setDraft({ ...draft, intent: event.target.value })}
          placeholder="Quand le visiteur cherche un hébergement"
        />
      </label>

      <label className="field">
        Instructions
        <textarea
          rows={3}
          value={draft.instructions}
          onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
        />
      </label>

      <label className="field">
        Propriété des données
        <UiSelect
          value={draft.ownershipPolicy}
          disabled={fiche !== null}
          onChange={(event) =>
            setDraft({ ...draft, ownershipPolicy: event.target.value as Draft["ownershipPolicy"] })
          }
        >
          <option value="shared">Données partagées (permissions existantes)</option>
          <option value="owner">Données individuelles (utilisateur inscrit)</option>
        </UiSelect>
      </label>
      {draft.ownershipPolicy === "owner" ? (
        <p className="hint">
          owner_id : identité système en lecture seule, attribuée à la création depuis la session de
          l’utilisateur inscrit. Politique immuable après création.
        </p>
      ) : null}
      <label className="field">
        Permission par défaut des nouvelles fiches
        <UiSelect
          value={draft.defaultScopeMode}
          onChange={(event) =>
            setDraft({
              ...draft,
              defaultScopeMode: event.target.value as Draft["defaultScopeMode"],
              defaultChatLinkIds:
                event.target.value === "restricted" ? draft.defaultChatLinkIds : [],
            })
          }
        >
          <option value="global">Partagée avec tous les chatbots</option>
          <option value="restricted">Restreinte à certains chatbots</option>
          <option value="none">Sans accès chatbot</option>
        </UiSelect>
      </label>
      {draft.defaultScopeMode === "restricted" ? (
        <div className="field">
          <span>Chatbots autorisés par défaut *</span>
          <ChatLinkPicker
            options={chatLinks}
            value={draft.defaultChatLinkIds}
            onChange={(defaultChatLinkIds) => setDraft({ ...draft, defaultChatLinkIds })}
          />
        </div>
      ) : null}

      <div className="chatbot-fields-head">
        <strong>Champs ({draft.fields.length})</strong>
      </div>

      {draft.fields.map((field, index) => (
        <div className="field-row" key={field.id}>
          <label className="field">
            Libellé
            <input
              type="text"
              value={field.label}
              placeholder="Ville"
              onChange={(event) => updateField(index, { label: event.target.value })}
            />
          </label>
          <label className="field">
            Type
            <UiSelect
              value={field.type}
              onChange={(event) =>
                updateField(index, { type: event.target.value as TemplateFieldType })
              }
            >
              {FIELD_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </UiSelect>
          </label>
          <label className="field checkbox">
            <input
              type="checkbox"
              checked={field.required}
              onChange={(event) => updateField(index, { required: event.target.checked })}
            />
            Obligatoire
          </label>
          {isFicheReferenceFieldType(field.type) ? (
            <label className="field">
              Fiche modèle
              <UiSelect
                value={field.ficheKey}
                onChange={(event) => updateField(index, { ficheKey: event.target.value })}
                required
              >
                <option value="">Choisir un modèle de fiches…</option>
                {availableFiches
                  .filter((entry) => entry.id !== fiche?.id)
                  .map((entry) => (
                    <option key={entry.id} value={entry.key}>
                      {entry.label} ({entry.key})
                    </option>
                  ))}
              </UiSelect>
              {availableFiches.length === 0 ? (
                <span className="hint">Aucun modèle de fiches disponible.</span>
              ) : null}
            </label>
          ) : null}
          {field.type === "select" || field.type === "multi" ? (
            <label className="field">
              Options (virgules)
              <input
                type="text"
                value={field.options}
                onChange={(event) => updateField(index, { options: event.target.value })}
              />
            </label>
          ) : null}
          {field.type === "number" ? (
            <label className="field">
              Unité (€, Ar…)
              <input
                type="text"
                maxLength={8}
                value={field.unit}
                onChange={(event) => updateField(index, { unit: event.target.value })}
              />
            </label>
          ) : null}
          <label className="field">
            Valeur par défaut
            <UiSelect
              value={field.defaultPolicyKind}
              onChange={(event) =>
                updateField(index, {
                  defaultPolicyKind: event.target.value as FieldDraft["defaultPolicyKind"],
                  defaultValue: "",
                  autoUpdate: false,
                })
              }
            >
              <option value="">Aucune</option>
              <option value="literal">Valeur fixe</option>
              {["text", "textarea", "url", "email"].includes(field.type) ? (
                <option value="uuid">UUID aléatoire</option>
              ) : null}
              {field.type === "datetime" ? <option value="now">Maintenant</option> : null}
              {field.type === "select" || field.type === "multi" || field.type === "date" ? (
                <option value="literal">Valeur fixe</option>
              ) : null}
              {field.type === "number" || field.type === "integer" ? (
                <option value="autoIncrement">Auto-incrément</option>
              ) : null}
              {field.type === "date" ? <option value="today">Aujourd’hui</option> : null}
            </UiSelect>
          </label>
          {field.defaultPolicyKind === "literal" ? (
            <label className="field">
              Valeur
              <input
                type="text"
                value={field.defaultValue}
                onChange={(event) => updateField(index, { defaultValue: event.target.value })}
              />
            </label>
          ) : null}
          {field.defaultPolicyKind === "now" || field.defaultPolicyKind === "today" ? (
            <label className="field checkbox">
              <input
                type="checkbox"
                checked={field.autoUpdate}
                onChange={(event) => updateField(index, { autoUpdate: event.target.checked })}
              />
              Mettre à jour à chaque modification
            </label>
          ) : null}
          {field.defaultPolicyKind === "uuid" || field.defaultPolicyKind === "autoIncrement" ? (
            <p className="hint">Généré automatiquement par le serveur à la création.</p>
          ) : null}
          {field.type === "file" ? (
            <>
              <fieldset className="field">
                <legend>Formats acceptés</legend>
                {FORMAT_GROUPS.map((group) => {
                  const formats = fileMimesForGroup(group.key);
                  const allSelected = formats.every((mime) => field.accept.includes(mime));
                  return (
                    <div key={group.key}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={(event) =>
                            updateField(index, {
                              accept: event.target.checked
                                ? [...new Set([...field.accept, ...formats])]
                                : field.accept.filter((mime) => !formats.includes(mime)),
                            })
                          }
                        />{" "}
                        {group.label} (tous)
                      </label>
                      <div className="tools" style={{ flexWrap: "wrap" }}>
                        {formats.map((mime) => (
                          <label key={mime} className="check">
                            <input
                              type="checkbox"
                              checked={field.accept.includes(mime)}
                              onChange={(event) =>
                                updateField(index, {
                                  accept: event.target.checked
                                    ? [...new Set([...field.accept, mime])]
                                    : field.accept.filter((entry) => entry !== mime),
                                })
                              }
                            />{" "}
                            {FILE_FORMATS[mime].label}
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
                <label className="field">
                  Extensions personnalisées (alimentation interne uniquement)
                  <input
                    type="text"
                    placeholder="glb, stl, csv"
                    value={field.customExtensions}
                    onChange={(event) =>
                      updateField(index, { customExtensions: event.target.value })
                    }
                  />
                </label>
                <span className="hint">
                  Formats opaques : autorisation de l’instance requise. Pas de collecte publique
                  pour ces extensions ; le template peut implémenter son propre rendu.
                </span>
                {field.accept.length === 0 ? (
                  <span className="hint">
                    Aucun format natif : ce champ ne pourra pas recevoir de pièce jointe en collecte
                    publique.
                  </span>
                ) : null}
              </fieldset>
              <label className="field">
                Nombre de fichiers max
                <input
                  type="number"
                  min={1}
                  max={ATTACHMENT_MAX_FILES}
                  value={field.maxFiles}
                  onChange={(event) =>
                    updateField(index, {
                      maxFiles: Math.max(
                        1,
                        Math.min(
                          ATTACHMENT_MAX_FILES,
                          Number.parseInt(event.target.value, 10) || 1,
                        ),
                      ),
                    })
                  }
                />
              </label>
              <label className="field">
                Taille max (Mo)
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={Math.max(1, Math.round(field.maxBytes / (1024 * 1024)))}
                  onChange={(event) =>
                    updateField(index, {
                      maxBytes:
                        Math.max(1, Math.min(10, Number.parseInt(event.target.value, 10) || 10)) *
                        1024 *
                        1024,
                    })
                  }
                />
              </label>
            </>
          ) : null}
          <button
            type="button"
            className="btn ghost small"
            onClick={() =>
              setDraft({
                ...draft,
                fields: draft.fields.filter((_entry, position) => position !== index),
              })
            }
          >
            Retirer
          </button>
        </div>
      ))}

      <div className="tools" style={{ marginTop: "0.75rem" }}>
        <button
          type="button"
          className="btn ghost small"
          onClick={() =>
            setDraft({
              ...draft,
              fields: [
                ...draft.fields,
                {
                  id: newId(),
                  name: "",
                  label: "",
                  type: "text",
                  required: false,
                  options: "",
                  example: "",
                  unit: "",
                  ficheKey: "",
                  accept: [...DEFAULT_FILE_ACCEPT],
                  customExtensions: "",
                  maxFiles: 1,
                  maxBytes: ATTACHMENT_MAX_BYTES,
                  defaultPolicyKind: "",
                  defaultValue: "",
                  autoUpdate: false,
                },
              ],
            })
          }
        >
          Ajouter un champ
        </button>
      </div>

      <div className="chatbot-fields-head" style={{ marginTop: "1.5rem" }}>
        <strong>Statuts de qualification ({draft.statuses.length})</strong>
        <button
          type="button"
          className="btn ghost small"
          onClick={() =>
            setDraft((current) => ({
              ...current,
              statuses: [
                ...current.statuses,
                {
                  key: "",
                  label: "",
                  order: current.statuses.length,
                  isDefault: current.statuses.length === 0,
                  archivedAt: null,
                  updatedAt: new Date().toISOString(),
                },
              ],
            }))
          }
        >
          Ajouter un statut
        </button>
      </div>
      <p className="hint">
        Les statuts sont des métadonnées internes : ils ne sont pas des champs du modèle de fiches
        et ne sont jamais affichés au visiteur.
      </p>
      {draft.statuses.map((status, index) => (
        <div className="field-row" key={status.key === "" ? status.updatedAt : status.key}>
          <label className="field">
            Statut
            <input
              type="text"
              value={status.label}
              placeholder="À qualifier"
              onChange={(event) => {
                const label = event.target.value;
                updateStatus(index, {
                  label,
                  ...(status.key === "" ? { key: slugifyStatusKey(label) } : {}),
                });
              }}
            />
          </label>
          <label className="field">
            Clé
            <input
              type="text"
              value={status.key}
              disabled={status.key !== "" && fiche !== null}
              onChange={(event) => updateStatus(index, { key: event.target.value })}
            />
          </label>
          <label className="field">
            Ordre
            <input
              type="number"
              value={status.order}
              onChange={(event) => updateStatus(index, { order: Number(event.target.value) })}
            />
          </label>
          <label className="field">
            Couleur
            <input
              type="text"
              value={status.color ?? ""}
              placeholder="#..."
              onChange={(event) => updateStatus(index, { color: event.target.value })}
            />
          </label>
          <label className="field checkbox">
            <input
              type="checkbox"
              checked={status.isDefault}
              onChange={() => setDefaultStatus(index)}
            />
            Défaut
          </label>
          <label className="field checkbox">
            <input
              type="checkbox"
              checked={status.archivedAt !== null}
              onChange={(event) =>
                updateStatus(index, {
                  archivedAt: event.target.checked ? new Date().toISOString() : null,
                })
              }
            />
            Archivé
          </label>
          <button
            type="button"
            className="btn ghost small"
            onClick={() =>
              setDraft((current) => ({
                ...current,
                statuses: current.statuses.filter((_entry, position) => position !== index),
              }))
            }
          >
            Retirer
          </button>
        </div>
      ))}

      <div className="tools">
        <button type="submit" className="btn" disabled={pending}>
          {pending
            ? "Enregistrement…"
            : fiche === null
              ? "Créer le modèle de fiches"
              : "Enregistrer la version"}
        </button>
        <button
          type="button"
          className="btn ghost"
          disabled={pending}
          onClick={() =>
            onCancel === undefined
              ? router.push(
                  fiche === null ? "/donnees" : `/donnees/${encodeURIComponent(fiche.key)}`,
                )
              : onCancel()
          }
        >
          Annuler
        </button>
      </div>
    </form>
  );
}
