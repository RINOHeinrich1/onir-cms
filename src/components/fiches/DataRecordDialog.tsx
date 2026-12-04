"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import type { FicheDto } from "@/components/fiches/types";
import type { FicheCollecteDto } from "@/components/fiches-collecte/types";
import { ChatLinkPicker } from "@/components/links/ChatLinkPicker";
import { type ChatLinkOption, loadChatLinkOptions } from "@/components/ui/chat-link-options";
import { Modal } from "@/components/ui/Modal";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import type { TemplateField } from "@/domain/entities/chat-template";
import { FICHE_RESOURCE_MIMES, ficheResourceKeyInfo } from "@/domain/fiche-resource";
import { ficheDashboardResourceUrl } from "@/lib/fiche-image";

type CategoryOption = { id: string; label: string; actif: boolean };
type ScopeMode = "global" | "restricted" | "none";

function initialValues(
  fields: readonly TemplateField[],
  fiche?: FicheDto,
): Record<string, unknown> {
  if (fiche !== undefined) return { ...fiche.data };
  return Object.fromEntries(fields.map((field) => [field.name, field.type === "multi" ? [] : ""]));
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

function DataRecordForm({
  model,
  fiche,
  onClose,
}: {
  model: FicheCollecteDto;
  fiche?: FicheDto | undefined;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    initialValues(model.fields, fiche),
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

  function setValue(name: string, value: unknown): void {
    setValues((current) => ({ ...current, [name]: value }));
  }

  async function uploadResource(field: TemplateField, file: File): Promise<void> {
    setUploading(field.name);
    setError(null);
    try {
      const form = new FormData();
      form.append("fichier", file);
      // Les anciennes images du modèle système gardent le contrat galerie historique.
      const route = model.key === "photos" ? "photo" : "resource";
      const response = await fetch(`/api/fiches/${route}`, { method: "POST", body: form });
      const json = (await response.json()) as { key?: string; error?: string };
      if (!response.ok || json.key === undefined) {
        throw new Error(json.error ?? "Import du fichier impossible");
      }
      setValue(field.name, json.key);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Import du fichier impossible");
    } finally {
      setUploading(null);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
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
      {model.fields.map((field) => {
        if (field.type !== "file") {
          return (
            <FieldInput
              key={field.name}
              field={field}
              value={values[field.name]}
              disabled={pending}
              onChange={(value) => setValue(field.name, value)}
            />
          );
        }
        const current = typeof values[field.name] === "string" ? String(values[field.name]) : "";
        const info = ficheResourceKeyInfo(current);
        const url =
          ficheDashboardResourceUrl(current) ??
          `/api/fiches/photo?key=${encodeURIComponent(current)}`;
        return (
          <div className="field" key={field.name}>
            <span>
              {field.label}
              {field.required ? " *" : ""}
            </span>
            {current !== "" && (info === null || info.mime.startsWith("image/")) ? (
              <Image
                src={url}
                alt={field.label}
                width={192}
                height={160}
                unoptimized
                style={{ maxWidth: "12rem", maxHeight: "10rem", objectFit: "cover" }}
              />
            ) : null}
            {info !== null && !info.mime.startsWith("image/") ? (
              <a href={url} target="_blank" rel="noreferrer">
                Consulter le fichier ({info.mime})
              </a>
            ) : null}
            <input
              type="file"
              accept={
                model.key === "photos"
                  ? "image/png,image/jpeg,image/webp,image/gif,image/avif"
                  : FICHE_RESOURCE_MIMES.join(",")
              }
              disabled={pending || uploading !== null}
              required={field.required && current === ""}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file !== undefined) void uploadResource(field, file);
              }}
            />
            {uploading === field.name ? <span className="hint">Import en cours…</span> : null}
            {current !== "" ? (
              <button
                type="button"
                className="btn ghost small"
                disabled={pending}
                onClick={() => setValue(field.name, "")}
              >
                Retirer le fichier
              </button>
            ) : null}
          </div>
        );
      })}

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

export function DataRecordDialog({ model, fiche }: { model: FicheCollecteDto; fiche?: FicheDto }) {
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
          <DataRecordForm model={model} fiche={fiche} onClose={() => setOpen(false)} />
        </Modal>
      ) : null}
    </>
  );
}
