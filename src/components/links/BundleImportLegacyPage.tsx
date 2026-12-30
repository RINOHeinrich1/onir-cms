"use client";

import { useEffect, useRef, useState } from "react";
import type {
  PreviewDecision,
  PreviewInput,
} from "@/application/use-cases/chatbot-bundle/preview-import";
import { UiSelect } from "@/components/ui/UiSelect";
import {
  REGISTERED_BUNDLE_V1_CODE,
  REGISTERED_BUNDLE_V1_MESSAGE,
} from "@/domain/chatbot-bundle/registered-v1";
import {
  type ArchiveMode,
  archiveCommitMetadata,
  archiveHeaders,
  type BundleCommitResult,
  type BundlePreview,
  buildArchiveRequest,
  canConfirm,
  commitRequest,
  MAX_BUNDLE_BYTES,
  newPreviewInput,
  withRef,
} from "./bundle-client";

type Group = "bindingOptions" | "dataOptions" | "webhookOptions";
const actionLabels: Record<string, string> = {
  create: "Créer",
  reuse: "Réutiliser",
  validated: "Validé",
  publish: "Configurer",
  none: "Aucun",
  omit: "Omettre",
  blocked: "Bloqué",
  choice_required: "Choix requis",
  warning: "Avertissement",
};
const statusLabels: Record<string, string> = {
  invalid: "Document invalide",
  blocked: "Import bloqué",
  choices_required: "Choix à effectuer",
  secrets_required: "Valeurs à renseigner",
  ready: "Prêt à confirmer",
};

const pendingCodes = new Set([
  "model_unresolved",
  "model_scope_unresolved",
  "binding_model_unresolved",
  "record_model_unresolved",
  "asset_not_used_in_resolved_plan",
]);
const decisionHelp: Record<string, string> = {
  model_rename_required:
    "Un modèle existe déjà avec ce nom mais une autre définition. Choisissez un nouveau nom pour importer celui-ci.",
  model_conflict: "Ce modèle entre en conflit avec un modèle existant.",
  model_scope_conflict: "Ce modèle existe avec une portée incompatible.",
  model_reuse_confirmation_required:
    "Un modèle compatible existe déjà. Confirmez son réemploi pour cette importation.",
  model_rename_target_unavailable: "Ce nouveau nom est déjà utilisé. Choisissez-en un autre.",
  record_import_or_omission_required: "Cette fiche peut être importée ou omise.",
  record_archive_confirmation_required: "Cette fiche est archivée. Confirmez son importation.",
  binding_model_unresolved: "En attente de la résolution du modèle.",
  record_model_unresolved: "En attente de la résolution du modèle.",
  model_scope_unresolved: "En attente de la résolution du modèle.",
  asset_not_used_in_resolved_plan: "Sera réévalué après les choix ci-dessus.",
  model_unresolved: "En attente de la résolution du modèle.",
};
function isPendingDecision(d: PreviewDecision): boolean {
  return pendingCodes.has(d.code);
}
function isPlannedDecision(d: PreviewDecision): boolean {
  return ["create", "reuse", "validated", "publish", "none"].includes(d.action);
}
function modelKeySuggestion(ref: string): string {
  const base = ref
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return base === "" ? "model-import" : `${base}-import`.slice(0, 80).replace(/-+$/g, "");
}

export function BundleImportLegacyPage({
  canImportData,
  onSourceChange,
}: {
  canImportData: boolean;
  onSourceChange?: (source: { text: string; archive: Uint8Array | null; name: string }) => void;
}) {
  const [input, setInput] = useState<PreviewInput>(() => newPreviewInput());
  const [sourceMode, setSourceMode] = useState<ArchiveMode>("json");
  const [archiveBytes, setArchiveBytes] = useState<Uint8Array | null>(null);
  const [archiveName, setArchiveName] = useState("");
  const [preview, setPreview] = useState<BundlePreview | null>(null);
  const [values, setValues] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [visibleSlots, setVisibleSlots] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<BundleCommitResult | null>(null);
  const [error, setError] = useState("");
  const [choiceText, setChoiceText] = useState<Record<string, string>>({});
  const [conflictMode, setConflictMode] = useState<"rename" | "replace" | null>(null);
  const [conflictConfirm, setConflictConfirm] = useState<Record<string, string>>({});
  const [recordOptions, setRecordOptions] = useState<
    { id: string; label: string; modelKey: string }[]
  >([]);
  const [recordOptionsError, setRecordOptionsError] = useState("");
  // Exact serialized request, including slots, only in ephemeral memory. Never log or store it.
  const retryBody = useRef<string | Uint8Array | null>(null);
  const retryHeaders = useRef<Record<string, string>>({ "Content-Type": "application/json" });
  const inFlight = useRef(false);
  const [resolutionPreview, setResolutionPreview] = useState<BundlePreview | null>(null);
  const [clock, setClock] = useState(0);
  useEffect(() => {
    onSourceChange?.({
      text: input.bundle,
      archive: archiveBytes,
      name: archiveName,
    });
  }, [input.bundle, archiveBytes, archiveName, onSourceChange]);
  useEffect(() => {
    if (!preview?.confirmation) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [preview]);
  useEffect(() => {
    if (!canImportData) return;
    let cancelled = false;
    void Promise.all([
      fetch("/api/fiches-collecte", { cache: "no-store" }),
      fetch("/api/fiches?filtre=toutes", { cache: "no-store" }),
    ])
      .then(async ([modelsResponse, recordsResponse]) => {
        if (!modelsResponse.ok || !recordsResponse.ok) throw new Error("Données indisponibles");
        const models = (await modelsResponse.json()) as {
          fiches?: { id: string; key: string }[];
        };
        const records = (await recordsResponse.json()) as {
          fiches?: {
            id: string;
            ficheCollecteId: string;
            data?: Record<string, unknown>;
            archivee?: boolean;
            conversationId?: string | null;
            appUserId?: string | null;
          }[];
        };
        if (cancelled) return;
        const keys = new Map((models.fiches ?? []).map((model) => [model.id, model.key]));
        setRecordOptions(
          (records.fiches ?? []).flatMap((record) => {
            if (
              record.archivee === true ||
              record.conversationId != null ||
              record.appUserId != null
            )
              return [];
            const key = keys.get(record.ficheCollecteId);
            if (!key) return [];
            return [
              {
                id: record.id,
                modelKey: key,
                label: `${key} — ${String(record.data?.nom ?? record.data?.label ?? record.id)}`,
              },
            ];
          }),
        );
      })
      .catch(() => {
        if (!cancelled) setRecordOptionsError("Sélecteur de fiches locales indisponible.");
      });
    return () => {
      cancelled = true;
    };
  }, [canImportData]);
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);
  function clearPreview() {
    setPreview(null);
    setValues(new Map());
    setVisibleSlots(new Set());
    setConfirmed(false);
    setError("");
  }
  function changeInput(next: PreviewInput, replaceBundle = false) {
    if (inFlight.current || retryBody.current) return;
    clearPreview();
    setInput(next);
    if (replaceBundle) {
      setResolutionPreview(null);
      setChoiceText({});
    }
  }
  function update(group: Group, next: Record<string, unknown>) {
    changeInput({ ...input, [group]: next });
  }
  function add(group: Group, key: string, ref: string, other?: string) {
    update(group, withRef(input[group], key, ref, other));
  }
  function setText(key: string, value: string) {
    setChoiceText((old) => ({ ...old, [key]: value }));
  }
  async function inspect(override?: PreviewInput) {
    if (inFlight.current || retryBody.current) return;
    const activeInput = override ?? input;
    if (
      sourceMode === "json" &&
      (!activeInput.bundle.trim() ||
        new TextEncoder().encode(activeInput.bundle).length > MAX_BUNDLE_BYTES)
    ) {
      setError("Fichier JSON requis (5 Mio maximum).");
      return;
    }
    if (sourceMode === "archive" && archiveBytes === null) {
      setError("Archive .onir-chatbot requise.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    clearPreview();
    setResolutionPreview(null);
    try {
      const url =
        sourceMode === "archive"
          ? "/api/links/import/archive/preview"
          : "/api/links/import/preview";
      const body =
        sourceMode === "archive"
          ? buildArchiveRequest(
              {
                bindingOptions: activeInput.bindingOptions,
                dataOptions: activeInput.dataOptions,
                webhookOptions: activeInput.webhookOptions,
              },
              archiveBytes as Uint8Array,
            )
          : JSON.stringify(activeInput);
      const response = await fetch(url, {
        method: "POST",
        headers:
          sourceMode === "archive" ? archiveHeaders() : { "Content-Type": "application/json" },
        cache: "no-store",
        body: body as BodyInit,
      });
      const data = (await response.json()) as BundlePreview;
      if ((data.ok === false && data.status === "invalid") || (response.ok && data.ok === true)) {
        setClock(Date.now());
        setPreview(data);
        setResolutionPreview(data);
        setConflictConfirm({});
        setConflictMode(
          data.ok &&
            data.decisions.some(
              (decision) =>
                decision.code === "model_rename_planned" ||
                decision.code === "model_reuse_confirmation_required",
            )
            ? "rename"
            : null,
        );
      } else setError(`Inspection impossible (HTTP ${response.status}).`);
    } catch {
      setError(
        sourceMode === "archive"
          ? "Inspection archive indisponible. Réessayez."
          : "Inspection indisponible. Réessayez.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function send() {
    if (inFlight.current) return;
    if (!retryBody.current) {
      if (!preview || !confirmed) return;
      try {
        retryBody.current =
          sourceMode === "archive"
            ? buildArchiveRequest(
                archiveCommitMetadata(input, preview, values, crypto.randomUUID(), Date.now()),
                archiveBytes as Uint8Array,
              )
            : JSON.stringify(
                commitRequest(input, preview, values, crypto.randomUUID(), Date.now()),
              );
        retryHeaders.current =
          sourceMode === "archive" ? archiveHeaders() : { "Content-Type": "application/json" };
      } catch (e) {
        setError(e instanceof Error ? e.message : "Confirmation impossible");
        return;
      }
    }
    inFlight.current = true;
    setPending(true);
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        sourceMode === "archive" ? "/api/links/import/archive" : "/api/links/import",
        {
          method: "POST",
          headers: retryHeaders.current,
          cache: "no-store",
          body: retryBody.current as BodyInit,
        },
      );
      if (!response.ok) {
        setError(
          `Import non confirmé (HTTP ${response.status}). Réessayer la même demande ou vérifier la liste avant d’abandonner.`,
        );
        return;
      }
      const data = (await response.json()) as BundleCommitResult;
      if (!data.linkId || !data.counts) throw new Error("Réponse incomplète");
      retryBody.current = null;
      setPending(false);
      setResult(data);
      setInput(newPreviewInput());
      setValues(new Map());
      setVisibleSlots(new Set());
      setPreview(null);
      setResolutionPreview(null);
      setChoiceText({});
      setConfirmed(false);
      setArchiveBytes(null);
      setArchiveName("");
      setSourceMode("json");
    } catch {
      setError(
        "Résultat inconnu. Réessayez exactement la même demande : aucun nouvel import ne sera demandé.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function abandon() {
    if (
      !window.confirm(
        "Le serveur a peut-être déjà créé le chatbot. Vérifiez la liste avant de lancer une nouvelle importation. Abandonner cette demande ?",
      )
    )
      return;
    retryBody.current = null;
    setPending(false);
    clearPreview();
    setResolutionPreview(null);
  }
  function controls(d: PreviewDecision) {
    if (d.action !== "choice_required" && d.action !== "blocked") return null;
    const key = `${d.stage}:${d.ref}:${d.code}`;
    const isModelRename =
      d.code === "model_rename_required" ||
      d.code === "model_conflict" ||
      d.code === "model_scope_conflict" ||
      d.code === "model_rename_target_unavailable";
    const text = choiceText[key] ?? (isModelRename ? modelKeySuggestion(d.ref) : "");
    const textControl = (label: string, apply: () => void) => (
      <div>
        <label className="field">
          {label}
          <input value={text} onChange={(e) => setText(key, e.target.value)} />
        </label>
        <button type="button" className="btn ghost small" disabled={!text.trim()} onClick={apply}>
          Appliquer
        </button>
      </div>
    );
    switch (d.code) {
      case "model_reuse_confirmation_required":
        return (
          <button
            className="btn ghost small"
            type="button"
            onClick={() => add("bindingOptions", "reuseModelRefs", d.ref)}
          >
            Confirmer le réemploi
          </button>
        );
      case "model_rename_required":
      case "model_conflict":
      case "model_scope_conflict":
      case "model_rename_target_unavailable":
        return textControl("Nouvelle clé du modèle", () => {
          const raw = input.bindingOptions.renameModels;
          const list = Array.isArray(raw) ? (raw as { ref: string; key: string }[]) : [];
          const reuse = input.bindingOptions.reuseModelRefs;
          update("bindingOptions", {
            ...input.bindingOptions,
            renameModels: [
              ...list.filter((r) => r.ref !== d.ref),
              { ref: d.ref, key: text.trim() },
            ],
            ...(Array.isArray(reuse) ? { reuseModelRefs: reuse.filter((r) => r !== d.ref) } : {}),
          });
        });
      case "privacy_reuse_confirmation_required":
        return (
          <button
            type="button"
            className="btn ghost small"
            onClick={() => add("bindingOptions", "reusePrivacyRefs", d.ref)}
          >
            Confirmer la politique locale
          </button>
        );
      case "privacy_local_link_confirmation_required":
        return textControl("Lien local de confidentialité", () =>
          update("bindingOptions", {
            ...input.bindingOptions,
            privacyLinks: {
              ...(input.bindingOptions.privacyLinks as Record<string, string> | undefined),
              [d.ref]: text.trim(),
            },
          }),
        );
      case "target_exposure_review_required":
        return (
          <button
            disabled={!canImportData}
            type="button"
            className="btn ghost small"
            onClick={() => {
              if (
                window.confirm(
                  "Le chatbot pourra exploiter les données autorisées du modèle local réutilisé. Confirmer cette exposition ?",
                )
              )
                add("dataOptions", "approveExposureRefs", d.ref);
            }}
          >
            Confirmer l’exposition du modèle
          </button>
        );
      case "record_import_or_omission_required":
      case "record_archive_confirmation_required":
      case "record_mapping_required":
      case "record_target_unavailable":
        return (
          <div>
            {(d.code === "record_mapping_required" || d.code === "record_target_unavailable") &&
            canImportData ? (
              <div>
                <label className="field">
                  Fiche locale autorisée
                  <UiSelect
                    value={choiceText[key] ?? ""}
                    onChange={(event) => setText(key, event.target.value)}
                    disabled={recordOptions.length === 0}
                  >
                    <option value="">Choisir une fiche…</option>
                    {recordOptions.map((record) => (
                      <option key={record.id} value={record.id}>
                        {record.label}
                      </option>
                    ))}
                  </UiSelect>
                </label>
                {recordOptionsError ? <p role="alert">{recordOptionsError}</p> : null}
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={!text.trim()}
                  onClick={() => {
                    const raw = input.dataOptions.recordMappings;
                    const list = Array.isArray(raw)
                      ? (raw as { ref: string; recordId: string }[])
                      : [];
                    const omit = input.dataOptions.omitRecordRefs;
                    update("dataOptions", {
                      ...input.dataOptions,
                      recordMappings: [
                        ...list.filter((r) => r.ref !== d.ref),
                        { ref: d.ref, recordId: text.trim() },
                      ],
                      ...(Array.isArray(omit)
                        ? { omitRecordRefs: omit.filter((r) => r !== d.ref) }
                        : {}),
                    });
                  }}
                >
                  Utiliser cette fiche
                </button>
              </div>
            ) : null}
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                const next = withRef(input.dataOptions, "omitRecordRefs", d.ref);
                if (Array.isArray(next.recordMappings))
                  next.recordMappings = next.recordMappings.filter((r) => r.ref !== d.ref);
                update("dataOptions", next);
              }}
            >
              Omettre cette fiche
            </button>
          </div>
        );
      case "webhook_review_required":
        return (
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              if (
                window.confirm(
                  "Confirmez avoir relu les valeurs HTTP littérales du webhook dans le JSON. Aucun appel réseau ne sera effectué.",
                )
              )
                add("webhookOptions", "reviewWebhookRefs", d.ref, "omitWebhookRefs");
            }}
          >
            Confirmer la revue HTTP
          </button>
        );
      default:
        return null;
    }
  }
  function applyModelRenames(decisions: PreviewDecision[]) {
    const raw = input.bindingOptions.renameModels;
    const list = Array.isArray(raw) ? [...(raw as { ref: string; key: string }[])] : [];
    const reuse = input.bindingOptions.reuseModelRefs;
    for (const decision of decisions) {
      const key = modelKeySuggestion(decision.ref);
      const index = list.findIndex((entry) => entry.ref === decision.ref);
      if (index >= 0) list[index] = { ref: decision.ref, key };
      else list.push({ ref: decision.ref, key });
    }
    update("bindingOptions", {
      ...input.bindingOptions,
      renameModels: list,
      ...(Array.isArray(reuse)
        ? { reuseModelRefs: reuse.filter((ref) => !decisions.some((d) => d.ref === ref)) }
        : {}),
    });
  }
  async function replaceConflictingModels() {
    const refs = displayed?.ok
      ? displayed.decisions
          .filter(
            (decision) =>
              decision.code === "model_rename_planned" ||
              decision.code === "model_reuse_confirmation_required",
          )
          .map((decision) => decision.ref)
      : [];
    if (refs.length === 0) return;
    const next: PreviewInput = {
      ...input,
      bindingOptions: { ...input.bindingOptions, replaceModelRefs: refs },
    };
    setInput(next);
    setConflictMode(null);
    await inspect(next);
  }
  async function reuseCompatibleModels() {
    const refs = displayed?.ok
      ? displayed.decisions
          .filter((decision) => decision.code === "model_reuse_confirmation_required")
          .map((decision) => decision.ref)
      : [];
    if (refs.length === 0) return;
    const current = Array.isArray(input.bindingOptions.reuseModelRefs)
      ? (input.bindingOptions.reuseModelRefs as string[])
      : [];
    const next: PreviewInput = {
      ...input,
      bindingOptions: {
        ...input.bindingOptions,
        reuseModelRefs: [...new Set([...current, ...refs])],
      },
    };
    setInput(next);
    setConflictMode(null);
    await inspect(next);
  }
  const displayed = resolutionPreview;
  const actionableDecisions = displayed?.ok
    ? displayed.decisions.filter((d) => !isPendingDecision(d) && !isPlannedDecision(d))
    : [];
  const pendingDecisions = displayed?.ok
    ? displayed.decisions.filter((d) => isPendingDecision(d))
    : [];
  const plannedDecisions = displayed?.ok
    ? displayed.decisions.filter((d) => !isPendingDecision(d) && isPlannedDecision(d))
    : [];
  const renameDecisions = actionableDecisions.filter(
    (d) => d.code === "model_rename_required" || d.code === "model_conflict",
  );
  const omittedRecords = Array.isArray(input.dataOptions.omitRecordRefs)
    ? (input.dataOptions.omitRecordRefs as string[])
    : [];
  const omittedRecordCount = displayed?.ok
    ? displayed.decisions.filter((d) => d.code === "record_omitted").length
    : omittedRecords.length;
  return (
    <section className="chatbot-config-page">
      <div className="panel" style={{ maxWidth: 960, margin: "24px auto", padding: 24 }}>
        <div className="page-head">
          <h1>Importer un projet</h1>
          <a
            className="btn ghost"
            href="/liens"
            onClick={(event) => {
              if (
                pending &&
                !window.confirm(
                  "Le résultat est inconnu. Quitter ferait perdre la demande exacte. Continuer ?",
                )
              )
                event.preventDefault();
            }}
          >
            Retour à la liste
          </a>
        </div>
        <p>
          Importez un JSON portable ou une archive .onir-chatbot. Le projet et ses webhooks sont
          créés désactivés. Le mode archive est soumis au feature flag serveur.
        </p>
        {error && (
          <p role="alert" className="alert error">
            {error}
          </p>
        )}
        {conflictMode !== null && displayed?.ok ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="model-conflict-title"
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0,0,0,.45)",
              zIndex: 50,
              display: "grid",
              placeItems: "center",
              padding: 16,
            }}
          >
            <div
              className="panel"
              style={{ maxWidth: 640, width: "100%", padding: 24, background: "white" }}
            >
              <h2 id="model-conflict-title">Modèles déjà présents</h2>
              <p>
                Les modèles suivants existent déjà. Choisissez comment traiter chacun : réutiliser
                s’il est compatible, renommer le nouveau, ou remplacer l’ancien.
              </p>
              <ul>
                {displayed.decisions
                  .filter(
                    (decision) =>
                      decision.code === "model_rename_planned" ||
                      decision.code === "model_reuse_confirmation_required",
                  )
                  .map((decision) => (
                    <li key={`${decision.ref}:${decision.code}`}>
                      <code>{decision.ref}</code> —{" "}
                      {decision.code === "model_reuse_confirmation_required"
                        ? "compatible, réemploi possible"
                        : "définition différente"}
                    </li>
                  ))}
              </ul>
              {conflictMode === "rename" ? (
                <>
                  {displayed.decisions.some(
                    (decision) => decision.code === "model_reuse_confirmation_required",
                  ) ? (
                    <>
                      <p className="hint">
                        Modèle compatible : réutilisez l’existant sans créer de doublon, sans
                        renommage et sans suppression. S’il est restreint à d’autres chatbots, le
                        nouveau chatbot sera ajouté à sa portée d’accès.
                      </p>
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => void reuseCompatibleModels()}
                      >
                        Réutiliser les modèles compatibles
                      </button>{" "}
                    </>
                  ) : null}
                  <p className="hint">
                    Renommer importe les nouveaux modèles sous une nouvelle clé. Les anciens
                    modèles, records et liens sont conservés.
                  </p>
                  <button type="button" className="btn ghost" onClick={() => setConflictMode(null)}>
                    Renommer automatiquement et continuer
                  </button>{" "}
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => setConflictMode("replace")}
                  >
                    Remplacer les anciens modèles
                  </button>
                </>
              ) : (
                <>
                  <p role="alert" className="hint">
                    Action destructive : l’ancien modèle, ses records et ses versions seront
                    supprimés. Si des liens utilisent ce modèle, leurs bindings seront retirés ; les
                    liens et leurs autres données sont conservés.
                  </p>
                  {displayed.decisions
                    .filter(
                      (decision) =>
                        decision.code === "model_rename_planned" ||
                        decision.code === "model_reuse_confirmation_required",
                    )
                    .map((decision) => (
                      <label className="field" key={`confirm-${decision.ref}`}>
                        Retapez <code>{decision.ref}</code> pour confirmer sa suppression
                        <input
                          value={conflictConfirm[decision.ref] ?? ""}
                          onChange={(event) =>
                            setConflictConfirm((old) => ({
                              ...old,
                              [decision.ref]: event.target.value,
                            }))
                          }
                        />
                      </label>
                    ))}
                  <button
                    type="button"
                    className="btn primary"
                    disabled={displayed.decisions
                      .filter(
                        (decision) =>
                          decision.code === "model_rename_planned" ||
                          decision.code === "model_reuse_confirmation_required",
                      )
                      .some((decision) => conflictConfirm[decision.ref] !== decision.ref)}
                    onClick={() => void replaceConflictingModels()}
                  >
                    Supprimer les anciens modèles et importer
                  </button>{" "}
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => setConflictMode("rename")}
                  >
                    Retour
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
        {result ? (
          <div role="status">
            <h2>Importation réussie{result.replayed ? " (résultat récupéré)" : ""}</h2>
            <ul>
              {Object.entries(result.counts).map(([name, count]) => (
                <li key={name}>
                  {name} : {count}
                </li>
              ))}
            </ul>
            {result.warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
            <a
              className="btn primary"
              href={`/liens/${encodeURIComponent(result.linkId)}/modifier`}
            >
              Ouvrir le projet désactivé
            </a>
          </div>
        ) : (
          <>
            <fieldset disabled={busy || pending}>
              <legend>1. Document et choix de données</legend>
              <label className="field">
                Format source
                <UiSelect
                  value={sourceMode}
                  onChange={(event) => {
                    setSourceMode(event.target.value as ArchiveMode);
                    setArchiveBytes(null);
                    setArchiveName("");
                    clearPreview();
                  }}
                >
                  <option value="json">JSON portable</option>
                  <option value="archive">Archive .onir-chatbot</option>
                </UiSelect>
              </label>
              {sourceMode === "archive" && (
                <label className="field">
                  Archive .onir-chatbot
                  <input
                    type="file"
                    accept=".onir-chatbot,application/zip"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setArchiveBytes(new Uint8Array(await file.arrayBuffer()));
                      setArchiveName(file.name);
                      clearPreview();
                    }}
                  />
                  {archiveName ? <span className="hint">{archiveName}</span> : null}
                </label>
              )}
              {sourceMode === "json" ? (
                <>
                  <label className="field">
                    Fichier JSON{" "}
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (file.size > MAX_BUNDLE_BYTES) {
                          setError("Fichier trop volumineux");
                          return;
                        }
                        inFlight.current = true;
                        setBusy(true);
                        try {
                          const text = await file.text();
                          inFlight.current = false;
                          changeInput(newPreviewInput(text), true);
                        } catch {
                          setError("Lecture du fichier impossible");
                        } finally {
                          inFlight.current = false;
                          setBusy(false);
                        }
                      }}
                    />
                  </label>
                  <label className="field">
                    Ou coller le JSON
                    <textarea
                      rows={9}
                      value={input.bundle}
                      spellCheck={false}
                      onChange={(e) => changeInput(newPreviewInput(e.target.value), true)}
                    />
                  </label>
                  <p className="hint">
                    Ne collez pas de secrets réels dans ce document. Les valeurs des slots sont
                    demandées séparément.
                  </p>
                </>
              ) : null}
              <label className="field">
                <input
                  type="checkbox"
                  disabled={!canImportData}
                  checked={input.dataOptions.includeRecords === true}
                  onChange={(e) =>
                    update("dataOptions", {
                      ...input.dataOptions,
                      includeRecords: e.target.checked,
                      includeArchivedRecords: false,
                    })
                  }
                />{" "}
                Importer les fiches livrées (données)
              </label>
              <label className="field">
                <input
                  type="checkbox"
                  disabled={input.dataOptions.includeRecords !== true}
                  checked={input.dataOptions.includeArchivedRecords === true}
                  onChange={(e) =>
                    update("dataOptions", {
                      ...input.dataOptions,
                      includeArchivedRecords: e.target.checked,
                    })
                  }
                />{" "}
                Inclure les fiches archivées
              </label>
              <button className="btn primary" type="button" onClick={() => void inspect()}>
                Prévisualiser
              </button>{" "}
              <button
                className="btn ghost"
                type="button"
                onClick={() => changeInput(newPreviewInput(input.bundle), true)}
              >
                Réinitialiser les choix
              </button>
              {displayed && (
                <div>
                  <h2>2. Plan d’importation</h2>
                  <p role="status">
                    {preview
                      ? statusLabels[displayed.status]
                      : "Choix modifiés : relancez la prévisualisation."}
                  </p>
                  {!displayed.ok ? (
                    <ul>
                      {displayed.issues.map((issue) => (
                        <li key={`${issue.code}:${issue.path}`}>
                          {issue.code === REGISTERED_BUNDLE_V1_CODE
                            ? REGISTERED_BUNDLE_V1_MESSAGE
                            : `${issue.code} — ${issue.path || "/"}`}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <>
                      <p>
                        Fiches à créer : {displayed.counts.recordsToCreate} · à réutiliser :{" "}
                        {displayed.counts.recordsToReuse}
                      </p>
                      {actionableDecisions.length === 0 && pendingDecisions.length === 0 ? (
                        <p role="status" className="hint">
                          Aucun choix supplémentaire : vous pouvez confirmer l’importation.
                        </p>
                      ) : null}
                      {actionableDecisions.length > 0 ? (
                        <div>
                          <h3>À traiter ({actionableDecisions.length})</h3>
                          {renameDecisions.length > 0 ? (
                            <p className="hint">
                              Ces noms de modèles sont déjà utilisés dans l’organisation avec une
                              autre définition. Choisissez un nouveau nom, ou utilisez le nom
                              proposé. Les bindings, fiches et assets associés seront résolus
                              automatiquement.
                            </p>
                          ) : null}
                          {renameDecisions.length > 1 ? (
                            <button
                              type="button"
                              className="btn ghost small"
                              onClick={() => applyModelRenames(renameDecisions)}
                            >
                              Utiliser les noms proposés pour les {renameDecisions.length} modèles
                            </button>
                          ) : null}
                          {omittedRecordCount > 0 ? (
                            <button
                              type="button"
                              className="btn ghost small"
                              onClick={() => {
                                const next = { ...input.dataOptions };
                                delete next.omitRecordRefs;
                                update("dataOptions", next);
                              }}
                            >
                              Réintégrer les fiches omises ({omittedRecordCount})
                            </button>
                          ) : null}
                          <ul>
                            {actionableDecisions.map((d) => (
                              <li key={`${d.stage}:${d.ref}:${d.code}`}>
                                <strong>
                                  {actionLabels[d.action]} — {d.ref}
                                </strong>
                                {decisionHelp[d.code] ? (
                                  <span className="hint"> — {decisionHelp[d.code]}</span>
                                ) : null}
                                <details>
                                  <summary>Détail technique</summary>
                                  <code>{d.code}</code> <code>{d.path}</code>
                                </details>
                                {controls(d)}
                                {d.stage === "webhooks_quotas" &&
                                  d.path.startsWith("/webhooks/") &&
                                  d.action !== "omit" && (
                                    <button
                                      type="button"
                                      className="btn ghost small"
                                      onClick={() =>
                                        add(
                                          "webhookOptions",
                                          "omitWebhookRefs",
                                          d.ref,
                                          "reviewWebhookRefs",
                                        )
                                      }
                                    >
                                      Omettre ce webhook
                                    </button>
                                  )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      {pendingDecisions.length > 0 ? (
                        <details>
                          <summary>
                            {pendingDecisions.length} éléments en attente de résolution automatique
                          </summary>
                          <ul>
                            {pendingDecisions.map((d) => (
                              <li key={`${d.stage}:${d.ref}:${d.code}`}>
                                {d.ref} — {d.code}
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                      {plannedDecisions.length > 0 ? (
                        <details>
                          <summary>{plannedDecisions.length} éléments prévus ou validés</summary>
                          <ul>
                            {plannedDecisions.map((d) => (
                              <li key={`${d.stage}:${d.ref}:${d.code}`}>
                                <strong>
                                  {actionLabels[d.action]} — {d.ref}
                                </strong>{" "}
                                · {d.code} <code>{d.path}</code>
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                      {displayed.decisions.some(
                        (d) => d.ref === "ai" && d.action === "choice_required",
                      ) && (
                        <div>
                          <h3>Préférence IA</h3>
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() =>
                              update("bindingOptions", {
                                ...input.bindingOptions,
                                aiChoice: { mode: "inherit" },
                              })
                            }
                          >
                            Hériter de l’organisation
                          </button>
                          {displayed.aiCandidates.map((candidate) => (
                            <button
                              type="button"
                              className="btn ghost small"
                              key={`${candidate.providerId}/${candidate.model}`}
                              onClick={() =>
                                update("bindingOptions", {
                                  ...input.bindingOptions,
                                  aiChoice: {
                                    mode: "assign",
                                    providerId: candidate.providerId,
                                    model: candidate.model,
                                  },
                                })
                              }
                            >
                              {candidate.label} — {candidate.model}
                            </button>
                          ))}
                        </div>
                      )}
                      <details>
                        <summary>Choix appliqués (sans secrets)</summary>
                        <pre>
                          {JSON.stringify(
                            {
                              bindingOptions: input.bindingOptions,
                              dataOptions: input.dataOptions,
                              webhookOptions: input.webhookOptions,
                            },
                            null,
                            2,
                          )}
                        </pre>
                      </details>
                      <button type="button" className="btn primary" onClick={() => void inspect()}>
                        Actualiser la prévisualisation
                      </button>
                    </>
                  )}
                </div>
              )}
              {preview?.confirmation && !canConfirm(preview, clock) && (
                <p role="status">Confirmation expirée : relancez la prévisualisation.</p>
              )}
              {preview?.ok && canConfirm(preview, clock) && (
                <div>
                  <h2>3. Confirmation</h2>
                  <p>
                    La preuve expire à {preview.confirmation?.expiresAt}. Aucun secret n’est envoyé
                    au preview.
                  </p>
                  {preview.secretSlots.map((slot) => (
                    <div key={slot.ref}>
                      <label className="field" htmlFor={`slot-${slot.ref}`}>
                        {slot.ref}
                        {visibleSlots.has(slot.ref) ? (
                          <textarea
                            id={`slot-${slot.ref}`}
                            rows={4}
                            spellCheck={false}
                            autoComplete="off"
                            value={values.get(slot.ref) ?? ""}
                            onChange={(e) => {
                              const value = e.target.value;
                              setValues((old) => new Map(old).set(slot.ref, value));
                              setConfirmed(false);
                            }}
                          />
                        ) : (
                          <input
                            id={`slot-${slot.ref}`}
                            type="password"
                            autoComplete="new-password"
                            value={
                              (values.get(slot.ref) ?? "").includes("\n")
                                ? ""
                                : (values.get(slot.ref) ?? "")
                            }
                            placeholder={
                              (values.get(slot.ref) ?? "").includes("\n")
                                ? "Valeur multiligne masquée"
                                : undefined
                            }
                            onChange={(e) => {
                              const value = e.target.value;
                              setValues((old) => new Map(old).set(slot.ref, value));
                              setConfirmed(false);
                            }}
                          />
                        )}
                      </label>
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() =>
                          setVisibleSlots((old) => {
                            const next = new Set(old);
                            if (next.has(slot.ref)) next.delete(slot.ref);
                            else next.add(slot.ref);
                            return next;
                          })
                        }
                      >
                        {visibleSlots.has(slot.ref)
                          ? "Masquer"
                          : "Afficher / saisir sur plusieurs lignes"}
                      </button>
                      <p>{slot.uses.map((use) => `${use.webhookRef} : ${use.path}`).join(" · ")}</p>
                    </div>
                  ))}
                  <label className="field">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />{" "}
                    Je confirme le plan, les omissions et la création désactivée.
                  </label>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={
                      !confirmed || preview.secretSlots.some((slot) => !values.get(slot.ref))
                    }
                    onClick={() => void send()}
                  >
                    Importer
                  </button>
                </div>
              )}
            </fieldset>
            {pending && (
              <div role="status">
                <p>
                  Demande figée en mémoire jusqu’à résolution. Ne fermez pas cette page si le
                  résultat est inconnu.
                </p>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => void send()}
                >
                  Réessayer la même demande
                </button>{" "}
                <button type="button" className="btn ghost" disabled={busy} onClick={abandon}>
                  Abandonner et vérifier la liste
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
