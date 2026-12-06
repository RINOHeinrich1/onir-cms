"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { FicheDto } from "@/components/fiches/types";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { ChatLinkPicker } from "@/components/links/ChatLinkPicker";
import { type ChatLinkOption, loadChatLinkOptions } from "@/components/ui/chat-link-options";
import { Modal } from "@/components/ui/Modal";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import {
  dataFileAcceptAttribute,
  dataFileConstraints,
  dataFileValues,
} from "@/domain/data-file-constraints";
import type { TemplateField } from "@/domain/entities/chat-template";
import { ficheResourceKeyInfo } from "@/domain/fiche-resource";
import { customFileExtensionFromName } from "@/domain/file-formats";
import { ficheDashboardFieldResourceUrl, ficheImageSource } from "@/lib/fiche-image";

type CategoryOption = { id: string; label: string; actif: boolean };
type ScopeMode = "global" | "restricted" | "none";

function initialValues(
  fields: readonly TemplateField[],
  fiche?: FicheDto,
): Record<string, unknown> {
  if (fiche !== undefined) return { ...fiche.data };
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      field.type === "multi" || field.type === "tableau_de_fiches" ? [] : "",
    ]),
  );
}

function initialScope(fiche?: FicheDto): ScopeMode {
  return fiche?.scopeMode === "restricted"
    ? "restricted"
    : fiche?.scopeMode === "none"
      ? "none"
      : "global";
}

function FieldInput({
  field,
  value,
  disabled,
  onChange,
}: {
  field: TemplateField;
  value: unknown;
  disabled: boolean;
  onChange: (value: unknown) => void;
}) {
  if (field.type === "multi") {
    const selected = Array.isArray(value) ? (value as string[]) : [];
    return (
      <fieldset className="field">
        <legend>
          {field.label}
          {field.required ? " *" : ""}
        </legend>
        {(field.options ?? []).map((option) => (
          <label key={option} className="check">
            <input
              type="checkbox"
              checked={selected.includes(option)}
              disabled={disabled}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected, option]
                    : selected.filter((entry) => entry !== option),
                )
              }
            />{" "}
            {option}
          </label>
        ))}
      </fieldset>
    );
  }

  if (field.type === "select") {
    return (
      <label className="field">
        {field.label}
        {field.required ? " *" : ""}
        <select
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          required={field.required}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">— Choisir —</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    );
  }

  if (field.type === "textarea") {
    return (
      <label className="field">
        {field.label}
        {field.required ? " *" : ""}
        <textarea
          rows={5}
          value={typeof value === "string" ? value : ""}
          disabled={disabled}
          required={field.required}
          placeholder={field.example ?? ""}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    );
  }

  const inputType =
    field.type === "email"
      ? "email"
      : field.type === "url" || field.type === "image"
        ? "url"
        : field.type === "number"
          ? "number"
          : field.type === "date"
            ? "date"
            : "text";
  return (
    <label className="field">
      {field.label}
      {field.required ? " *" : ""}
      <input
        type={inputType}
        value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
        disabled={disabled}
        required={field.required}
        placeholder={field.example ?? ""}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

type Schema = { key: string; fields: readonly TemplateField[]; subFiches?: readonly Schema[] };
type Schemas = Record<string, readonly TemplateField[]>;
type Upload = (
  field: TemplateField,
  path: string,
  legacyPhoto: boolean,
  files: File[],
  current: string[],
  onChange: (entries: string[]) => void,
) => Promise<void>;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function RecordFields({
  schema,
  schemas,
  path = "",
  values,
  disabled,
  uploading,
  onChange,
  onUpload,
  depth = 0,
}: {
  schema: Schema;
  schemas: Schemas | undefined;
  path?: string;
  values: Record<string, unknown>;
  disabled: boolean;
  uploading: string | null;
  onChange: (value: Record<string, unknown>) => void;
  onUpload: Upload;
  depth?: number;
}) {
  const rowKeys = useRef<Record<string, string[]>>({});
  const nextRowKey = useRef(0);
  const keysFor = (path: string, length: number): string[] => {
    const keys = rowKeys.current[path] ?? [];
    while (keys.length < length) keys.push(`row-${nextRowKey.current++}`);
    rowKeys.current[path] = keys;
    return keys;
  };
  return schema.fields.map((field) => {
    const fieldPath = path === "" ? field.name : `${path}.${field.name}`;
    const value = values[field.name];
    const set = (next: unknown) => onChange({ ...values, [field.name]: next });
    if (field.type === "file") {
      const legacyPhoto = schema.key === "photos";
      const constraints = dataFileConstraints(field, legacyPhoto);
      const current = dataFileValues(value);
      const store = (entries: string[]) =>
        set(constraints.maxFiles === 1 ? (entries[0] ?? "") : entries);
      return (
        <div className="field" key={field.name}>
          <span>
            {field.label}
            {field.required ? " *" : ""}
          </span>
          {current.map((entry, index) => {
            const url = ficheDashboardFieldResourceUrl(entry, "file");
            const image = ficheImageSource([field], { [field.name]: entry });
            const info = ficheResourceKeyInfo(entry);
            return (
              <div key={entry}>
                {image !== null && url !== null ? (
                  <Image
                    src={image}
                    alt={field.label}
                    width={192}
                    height={160}
                    unoptimized
                    style={{ maxWidth: "12rem", maxHeight: "10rem", objectFit: "cover" }}
                  />
                ) : url !== null ? (
                  <a href={url} target="_blank" rel="noreferrer">
                    Consulter le fichier{info === null ? "" : ` (${info.mime})`}
                  </a>
                ) : (
                  <span className="hint">Référence historique</span>
                )}
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={disabled}
                  onClick={() => store(current.filter((_, position) => position !== index))}
                >
                  Retirer le fichier
                </button>
              </div>
            );
          })}
          <input
            type="file"
            accept={dataFileAcceptAttribute(constraints)}
            multiple={constraints.maxFiles > 1}
            disabled={
              disabled ||
              dataFileAcceptAttribute(constraints) === "" ||
              current.length >= constraints.maxFiles
            }
            onChange={(event) => {
              const files = Array.from<File>(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              if (files.length > 0)
                void onUpload(field, fieldPath, legacyPhoto, files, current, store);
            }}
          />
          <span className="hint">
            {current.length}/{constraints.maxFiles} fichier(s) ·{" "}
            {Number((constraints.maxBytes / 1024 / 1024).toFixed(2))} Mio max par fichier ·{" "}
            {dataFileAcceptAttribute(constraints)}
          </span>
          {uploading === fieldPath ? <span className="hint">Import en cours…</span> : null}
        </div>
      );
    }
    if (field.type === "fiche" || field.type === "tableau_de_fiches") {
      const childFields = field.ficheKey === undefined ? undefined : schemas?.[field.ficheKey];
      const child =
        schema.subFiches?.find((entry) => entry.key === field.ficheKey) ??
        (childFields === undefined
          ? undefined
          : { key: field.ficheKey ?? "", fields: childFields });
      if (child === undefined || depth >= 3)
        return (
          <p key={field.name} className="hint">
            {field.label} : schéma enfant indisponible.
          </p>
        );
      if (field.type === "fiche") {
        const present = value !== null && typeof value === "object" && !Array.isArray(value);
        return (
          <fieldset className="field" key={field.name}>
            <legend>
              {field.label}
              {field.required ? " *" : ""}
            </legend>
            {present ? (
              <RecordFields
                schema={child}
                schemas={schemas}
                path={fieldPath}
                values={record(value)}
                disabled={disabled}
                uploading={uploading}
                onChange={set}
                onUpload={onUpload}
                depth={depth + 1}
              />
            ) : (
              <button
                type="button"
                className="btn ghost small"
                disabled={disabled}
                onClick={() => set(initialValues(child.fields))}
              >
                Ajouter
              </button>
            )}
            {present && !field.required ? (
              <button
                type="button"
                className="btn ghost small"
                disabled={disabled}
                onClick={() => set("")}
              >
                Retirer la sous-fiche
              </button>
            ) : null}
          </fieldset>
        );
      }
      const rows = Array.isArray(value) ? value : [];
      const keys = keysFor(fieldPath, rows.length);
      return (
        <fieldset className="field" key={field.name}>
          <legend>
            {field.label}
            {field.required ? " *" : ""}
          </legend>
          {rows.map((row, index) => (
            <fieldset className="field" key={keys[index] ?? `row-${index}`}>
              <legend>Ligne {index + 1}</legend>
              <RecordFields
                schema={child}
                schemas={schemas}
                path={`${fieldPath}[${index}]`}
                values={record(row)}
                disabled={disabled}
                uploading={uploading}
                onChange={(next) =>
                  set(rows.map((entry, position) => (index === position ? next : entry)))
                }
                onUpload={onUpload}
                depth={depth + 1}
              />
              <button
                type="button"
                className="btn ghost small"
                disabled={disabled}
                onClick={() => {
                  keys.splice(index, 1);
                  set(rows.filter((_, position) => position !== index));
                }}
              >
                Retirer la ligne
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            className="btn ghost small"
            disabled={disabled}
            onClick={() => {
              keys.push(`row-${nextRowKey.current++}`);
              set([...rows, initialValues(child.fields)]);
            }}
          >
            Ajouter une ligne
          </button>
        </fieldset>
      );
    }
    return (
      <FieldInput key={field.name} field={field} value={value} disabled={disabled} onChange={set} />
    );
  });
}

function DataRecordForm({
  model,
  fiche,
  schemas,
  onClose,
}: {
  model: FicheCollecteDto;
  fiche?: FicheDto | undefined;
  schemas?: Schemas | undefined;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const schema: Schema = fiche?.definition ?? model;
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    initialValues(schema.fields, fiche),
  );
  const [scopeMode, setScopeMode] = useState<ScopeMode>(() => initialScope(fiche));
  const [chatLinkIds, setChatLinkIds] = useState<string[]>(() => fiche?.chatLinkIds ?? []);
  const [categoryIds, setCategoryIds] = useState<string[]>(() => fiche?.categoryIds ?? []);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [links, setLinks] = useState<ChatLinkOption[]>([]);
  const [pending, setPending] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  useEffect(() => {
    void (async () => {
      try {
        const [categoriesResponse, linkOptions] = await Promise.all([
          fetch("/api/categories", { cache: "no-store" }),
          loadChatLinkOptions(),
        ]);
        const json = (await categoriesResponse.json()) as { categories?: CategoryOption[] };
        if (!categoriesResponse.ok) throw new Error("Chargement des catégories impossible");
        setCategories((json.categories ?? []).filter((category) => category.actif));
        setLinks(linkOptions);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Erreur de chargement");
      }
    })();
  }, []);

  const uploadResource: Upload = async (
    field,
    fieldPath,
    legacyPhoto,
    files,
    current,
    onChange,
  ) => {
    const constraints = dataFileConstraints(field, legacyPhoto);
    if (
      current.length + files.length > constraints.maxFiles ||
      files.some((file) => file.size === 0 || file.size > constraints.maxBytes)
    ) {
      setError(
        `« ${field.label} » : ${constraints.maxFiles} fichier(s) maximum, ${constraints.maxBytes} octets par fichier`,
      );
      return;
    }
    setUploading(fieldPath);
    setError(null);
    const next = [...current];
    try {
      for (const file of files) {
        const form = new FormData();
        form.append("fichier", file);
        const customExtension = customFileExtensionFromName(file.name);
        if (
          customExtension !== undefined &&
          constraints.customExtensions?.includes(customExtension)
        )
          form.append("customFormat", "true");
        form.append("fieldPath", fieldPath);
        form.append(
          fiche === undefined ? "ficheCollecteId" : "ficheId",
          fiche === undefined ? model.id : fiche.id,
        );
        const route = legacyPhoto ? "photo" : "resource";
        const response = await fetch(`/api/fiches/${route}`, { method: "POST", body: form });
        const json = (await response.json()) as { key?: string; error?: string };
        if (!response.ok || json.key === undefined)
          throw new Error(json.error ?? "Import du fichier impossible");
        next.push(json.key);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Import du fichier impossible");
    } finally {
      if (next.length > current.length) onChange(next);
      setUploading(null);
    }
  };

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (uploading !== null || pending) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(
        fiche === undefined ? "/api/fiches" : `/api/fiches/${fiche.id}`,
        {
          method: fiche === undefined ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(fiche === undefined ? { ficheCollecteId: model.id } : {}),
            data: values,
            chatLinkIds: scopeMode === "restricted" ? chatLinkIds : [],
            scopeMode,
            categoryIds,
          }),
        },
      );
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Enregistrement impossible");
      toast.success(fiche === undefined ? "Fiche créée." : "Fiche mise à jour.");
      onClose();
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="form data-record-form" onSubmit={(event) => void save(event)} noValidate>
      {error !== null ? <p className="alert error">{error}</p> : null}
      <RecordFields
        schema={schema}
        schemas={fiche === undefined ? schemas : undefined}
        values={values}
        disabled={pending || uploading !== null}
        uploading={uploading}
        onChange={setValues}
        onUpload={uploadResource}
      />

      <label className="field">
        Portée
        <select
          value={scopeMode}
          disabled={pending}
          onChange={(event) => setScopeMode(event.target.value as ScopeMode)}
        >
          <option value="global">Partagée avec tous les chatbots</option>
          <option value="restricted">Restreinte à certains chatbots</option>
          <option value="none">Sans accès chatbot</option>
        </select>
      </label>
      {scopeMode === "restricted" ? (
        <div className="field">
          <span>Chatbots autorisés *</span>
          <ChatLinkPicker
            options={links}
            value={chatLinkIds}
            onChange={setChatLinkIds}
            disabled={pending}
          />
        </div>
      ) : null}

      <fieldset className="field">
        <legend>Catégories (optionnel)</legend>
        {categories.length === 0 ? (
          <p className="hint">Aucune catégorie active.</p>
        ) : (
          categories.map((category) => (
            <label key={category.id} className="check">
              <input
                type="checkbox"
                checked={categoryIds.includes(category.id)}
                disabled={pending}
                onChange={() =>
                  setCategoryIds((current) =>
                    current.includes(category.id)
                      ? current.filter((id) => id !== category.id)
                      : [...current, category.id],
                  )
                }
              />{" "}
              {category.label}
            </label>
          ))
        )}
      </fieldset>

      <div className="actions">
        <button type="button" className="btn ghost small" disabled={pending} onClick={onClose}>
          Annuler
        </button>
        <button type="submit" className="btn small" disabled={pending || uploading !== null}>
          {pending ? "Enregistrement…" : fiche === undefined ? "Créer la fiche" : "Enregistrer"}
        </button>
      </div>
    </form>
  );
}

export function DataRecordDialog({
  model,
  fiche,
  schemas,
}: {
  model: FicheCollecteDto;
  fiche?: FicheDto;
  schemas?: Schemas;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={fiche === undefined ? "btn small" : "btn ghost small"}
        onClick={() => setOpen(true)}
      >
        {fiche === undefined ? "+ Nouvelle fiche" : "Modifier"}
      </button>
      {open ? (
        <Modal
          title={
            fiche === undefined ? `Nouvelle fiche — ${model.label}` : `Modifier — ${model.label}`
          }
          onClose={() => setOpen(false)}
          wide
        >
          <DataRecordForm
            model={model}
            fiche={fiche}
            schemas={schemas}
            onClose={() => setOpen(false)}
          />
        </Modal>
      ) : null}
    </>
  );
}
