"use client";

import { useMemo, useRef, useState } from "react";
import { UiSelect } from "@/components/ui/UiSelect";
import { archiveHeaders, buildArchiveRequest } from "./bundle-client";

type DecisionAction = string;
type Decision = {
  key: string;
  subject: { kind: string; ref?: string; surface?: string; contractKey?: string };
  observation: string;
  state: "automatic" | "choice_required" | "selected" | "resolution_required" | "blocked";
  action: DecisionAction | null;
  allowedActions: readonly DecisionAction[];
};
type Draft = {
  status: string;
  basisHash?: string;
  decisions: readonly Decision[];
};
type Plan = {
  status: string;
  planHash?: string;
  issues?: readonly { code: string; path: string }[];
  operations?: readonly { subject: { kind: string; ref?: string }; action: string }[];
  requiredSecretRefs?: readonly string[];
  registration?: { approvalRequired?: boolean; twoFactorRequired?: boolean };
  channels?: Record<string, { enabled: boolean; identificationMode: string }>;
  confirmation?: { expiresAt: string; proof: string };
  readyToProvision?: boolean;
};
type PlanResponse =
  | { ok: true; draft: Draft; plan: Plan }
  | { ok: false; issues: readonly { code: string; path: string }[]; status: number };
type CommitResult = { projectId: string; replayed: boolean; warnings: readonly string[] };

const actionLabels: Record<string, string> = {
  create_project_inactive: "Créer le projet (inactif)",
  preserve_access_policy: "Conserver la politique d’accès",
  reuse_template: "Réutiliser le modèle visuel",
  install_template: "Installer le modèle visuel",
  create_model: "Créer le modèle de données",
  reuse_model: "Réutiliser le modèle de données",
  create_model_version: "Créer une version du modèle",
  reuse_model_version: "Réutiliser une version du modèle",
  create_privacy_policy: "Créer la politique de confidentialité",
  reuse_privacy_policy: "Réutiliser la politique de confidentialité",
  assign_profile: "Associer le modèle de profil",
  create_record: "Créer les données sélectionnées",
  preserve_source_disabled: "Conserver la source désactivée",
  preserve_empty_selection: "Conserver la sélection vide",
  expose_declared_source: "Exposer la source déclarée",
  preserve_legacy_sources: "Conserver les sources historiques",
  create_view: "Créer la vue métier",
  create_attachment: "Créer l’attachement de vue",
  preserve_attachment_disabled: "Conserver l’attachement désactivé",
  publish_binding: "Publier la liaison",
  mask_default_binding: "Masquer la liaison par défaut",
  leave_binding_unbound: "Laisser la liaison non liée",
  reuse_template_package: "Réutiliser le package du modèle visuel",
  create_webhook_disabled: "Créer le webhook désactivé",
  inherit_response_route: "Hériter du routage IA",
  assign_preferred_model: "Utiliser le modèle IA préféré",
};
const kindLabels: Record<string, string> = {
  project: "Projet",
  access: "Accès",
  legacy_sources: "Sources historiques",
  response_ai: "Réponse IA",
  capacity: "Capacité",
  storage: "Stockage",
  template: "Modèle visuel",
  model: "Modèle de données",
  model_version: "Version de modèle",
  privacy: "Confidentialité",
  profile: "Profil utilisateur",
  record: "Donnée sélectionnée",
  source_model: "Source de données",
  source_resource: "Ressource source",
  view: "Vue métier",
  attachment: "Attachement de vue",
  asset: "Fichier",
  webhook: "Webhook",
  secret: "Valeur secrète",
  binding: "Liaison",
  configuration: "Configuration",
};
const issueLabels: Record<string, string> = {
  template_install_required: "Un modèle visuel doit être installé ou fourni.",
  template_package_required: "Le package du modèle visuel est nécessaire.",
  template_package_bytes_required: "Le fichier du modèle visuel doit être fourni dans l’archive.",
  template_supplied_package_invalid_or_different:
    "Le package fourni ne correspond pas au modèle attendu.",
  asset_bytes_required: "Certains fichiers doivent être fournis dans l’archive.",
  asset_permission_denied: "Vous n’avez pas le droit d’importer ce fichier.",
  asset_integrity_failed: "Un fichier fourni est corrompu ou ne correspond pas.",
  record_native_materialization_required: "Les données sélectionnées nécessitent une résolution.",
  blocked: "Certaines dépendances sont bloquantes.",
  choices_required: "Des choix sont nécessaires avant de créer le projet.",
  resolution_required: "Des éléments doivent être résolus avant de créer le projet.",
};
function actionLabel(action: string): string {
  return actionLabels[action] ?? "Action recommandée";
}
function issueLabel(code: string): string {
  return issueLabels[code] ?? "Une vérification complémentaire est requise.";
}
function subjectLabel(subject: Decision["subject"]): string {
  const kind = kindLabels[subject.kind] ?? "Ressource";
  if (subject.kind === "binding" && subject.contractKey)
    return `${kind} « ${subject.contractKey} »`;
  if (subject.ref) return `${kind} ${subject.ref}`;
  return kind;
}
function jsonBundle(
  text: string,
): { spec?: { metadata?: { name?: string }; project?: { label?: string } } } | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      (parsed as { format?: unknown }).format === "onir.project-bundle"
    )
      return parsed as { spec?: { metadata?: { name?: string }; project?: { label?: string } } };
    return null;
  } catch {
    return null;
  }
}

export function ProjectBundleImportPanel({
  canImportData,
  initialText = "",
  initialArchive = null,
  initialArchiveName = "",
}: {
  canImportData: boolean;
  initialText?: string;
  initialArchive?: Uint8Array | null;
  initialArchiveName?: string;
}) {
  const [sourceMode, setSourceMode] = useState<"json" | "archive">(
    initialArchive !== null ? "archive" : "json",
  );
  const [text, setText] = useState(initialText);
  const [archive, setArchive] = useState<Uint8Array | null>(initialArchive);
  const [archiveName, setArchiveName] = useState(initialArchiveName);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [reviewPlan, setReviewPlan] = useState<Plan | null>(null);
  const [confirmedPlan, setConfirmedPlan] = useState<Plan | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [selectedChoices, setSelectedChoices] = useState<{ key: string; action: DecisionAction }[]>(
    [],
  );
  const [result, setResult] = useState<CommitResult | null>(null);
  const [issues, setIssues] = useState<readonly { code: string; path: string }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRequest = useRef<{ body: BodyInit; headers: Record<string, string> } | null>(null);
  const bundle = useMemo(
    () => (sourceMode === "json" ? jsonBundle(text) : null),
    [sourceMode, text],
  );
  const projectLabel =
    bundle?.spec?.project?.label ??
    bundle?.spec?.metadata?.name ??
    archiveName ??
    "Projet portable";
  const choiceDecisions = draft?.decisions.filter((d) => d.state === "choice_required") ?? [];
  const created = new Set<string>();
  const reused = new Set<string>();
  for (const decision of draft?.decisions ?? []) {
    const kind = decision.subject.kind;
    const action = decision.action ?? "";
    if (
      action.startsWith("create") ||
      action === "install_template" ||
      action === "publish_binding"
    )
      created.add(`${kind}:${decision.subject.ref ?? ""}`);
    if (action.startsWith("reuse") || action === "preserve_access_policy")
      reused.add(`${kind}:${decision.subject.ref ?? ""}`);
  }
  const planIssues = plan?.issues ?? reviewPlan?.issues ?? [];
  const allIssues = [...issues, ...planIssues];

  async function sendPlan(payload: Record<string, unknown>, useArchive: boolean) {
    const body = useArchive
      ? buildArchiveRequest(payload, archive as Uint8Array)
      : JSON.stringify(payload);
    const response = await fetch("/api/project-bundles/plan/final", {
      method: "POST",
      cache: "no-store",
      headers: useArchive ? archiveHeaders() : { "Content-Type": "application/json" },
      body: body as BodyInit,
    });
    return {
      status: response.status,
      data: (await response.json().catch(() => null)) as PlanResponse | null,
    };
  }

  function resetResolution() {
    setDraft(null);
    setPlan(null);
    setReviewPlan(null);
    setConfirmedPlan(null);
    setSelectedChoices([]);
    setChoices({});
    setSecretValues({});
    setIssues([]);
    setError("");
    pendingRequest.current = null;
    setPending(false);
  }

  async function analyze() {
    if (busy) return;
    const useArchive = sourceMode === "archive";
    if (!useArchive && bundle === null) {
      setError("Fichier projet portable JSON requis.");
      return;
    }
    if (useArchive && archive === null) {
      setError("Archive projet requise.");
      return;
    }
    resetResolution();
    setResult(null);
    setBusy(true);
    try {
      const response = await sendPlan(
        useArchive ? { choices: [] } : { bundle, choices: [] },
        useArchive,
      );
      if (response.data === null) {
        setError("Analyse du projet impossible.");
        return;
      }
      if (!response.data.ok) {
        setIssues(response.data.issues ?? []);
        setError("Le projet ne peut pas encore être créé.");
        return;
      }
      setDraft(response.data.draft);
      setPlan(response.data.plan);
      if (response.data.plan.status === "confirmation_required") setReviewPlan(response.data.plan);
      if (response.data.draft.decisions.some((d) => d.state === "choice_required")) {
        const defaults: Record<string, string> = {};
        for (const decision of response.data.draft.decisions) {
          if (decision.state === "choice_required" && decision.allowedActions[0] !== undefined)
            defaults[decision.key] = decision.allowedActions[0];
        }
        setChoices(defaults);
      }
    } catch {
      setError("Analyse indisponible. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function submitChoices() {
    if (busy || draft === null) return;
    const actions = choiceDecisions.map((decision) => {
      const action = choices[decision.key] ?? decision.allowedActions[0];
      if (!action) throw new Error("Choix manquant");
      return { key: decision.key, action };
    });
    setBusy(true);
    setError("");
    try {
      const payload =
        sourceMode === "archive"
          ? { choices: actions, basisHash: draft.basisHash }
          : { bundle, choices: actions, basisHash: draft.basisHash };
      const response = await sendPlan(payload, sourceMode === "archive");
      if (response.data === null) {
        setError("Résolution du projet impossible.");
        return;
      }
      if (!response.data.ok) {
        setIssues(response.data.issues ?? []);
        setError("Le projet ne peut pas encore être créé.");
        return;
      }
      setSelectedChoices(actions);
      setDraft(response.data.draft);
      setPlan(response.data.plan);
      if (response.data.plan.status === "confirmation_required") setReviewPlan(response.data.plan);
      else if (
        response.data.plan.status === "ready" ||
        response.data.plan.status === "confirmed_requires_secrets"
      )
        setConfirmedPlan(response.data.plan);
    } catch {
      setError("Résolution indisponible. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmPlan() {
    if (busy || draft === null || reviewPlan?.planHash === undefined) return;
    setBusy(true);
    setError("");
    try {
      // Resolved decisions are now "selected". Reuse the exact choices reviewed by the user.
      const actions = selectedChoices;
      const payload =
        sourceMode === "archive"
          ? {
              choices: actions,
              basisHash: draft.basisHash,
              confirmPlanHash: reviewPlan.planHash,
            }
          : {
              bundle,
              choices: actions,
              basisHash: draft.basisHash,
              confirmPlanHash: reviewPlan.planHash,
            };
      const response = await sendPlan(payload, sourceMode === "archive");
      if (response.data === null || !response.data.ok) {
        setError("Confirmation impossible. Actualisez l’analyse.");
        return;
      }
      if (
        response.data.plan.status !== "ready" &&
        response.data.plan.status !== "confirmed_requires_secrets"
      ) {
        setPlan(response.data.plan);
        setError("Le plan a changé : relancez l’analyse.");
        return;
      }
      setConfirmedPlan(response.data.plan);
      setReviewPlan(response.data.plan);
      setSecretValues({});
    } catch {
      setError("Confirmation indisponible. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function commitProject() {
    if (
      busy ||
      confirmedPlan === null ||
      draft === null ||
      confirmedPlan.confirmation === undefined
    )
      return;
    if (!pendingRequest.current) {
      const required = confirmedPlan.requiredSecretRefs ?? [];
      const secretValuesList = required.map((ref) => {
        const value = secretValues[ref] ?? "";
        if (value === "") throw new Error("Tous les champs secrets sont requis");
        return { ref, value };
      });
      const common = {
        choices: selectedChoices,
        basisHash: draft.basisHash,
        planHash: confirmedPlan.planHash,
        confirmation: confirmedPlan.confirmation,
        idempotencyKey: crypto.randomUUID(),
        secretValues: secretValuesList,
      };
      pendingRequest.current =
        sourceMode === "archive"
          ? {
              body: buildArchiveRequest(common, archive as Uint8Array) as BodyInit,
              headers: archiveHeaders(),
            }
          : {
              body: JSON.stringify({ bundle, ...common }),
              headers: { "Content-Type": "application/json" },
            };
    }
    setBusy(true);
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/project-bundles/commit", {
        method: "POST",
        cache: "no-store",
        headers: pendingRequest.current.headers,
        body: pendingRequest.current.body,
      });
      if (!response.ok) {
        setError(
          `Création non confirmée (HTTP ${response.status}). Vous pouvez réessayer exactement la même demande.`,
        );
        return;
      }
      const data = (await response.json()) as CommitResult;
      if (!data?.projectId) throw new Error("Réponse incomplète");
      pendingRequest.current = null;
      setPending(false);
      setResult(data);
    } catch {
      setError(
        "Résultat inconnu. Réessayez exactement la même demande : aucun doublon ne sera créé.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (result !== null) {
    return (
      <section className="chatbot-config-page">
        <div className="panel" style={{ maxWidth: 960, margin: "24px auto", padding: 24 }}>
          <div className="page-head">
            <h1>Importer un projet</h1>
            <a className="btn ghost" href="/liens">
              Retour à la liste
            </a>
          </div>
          <div role="status">
            <h2>Projet créé{result.replayed ? " (résultat récupéré)" : ""}</h2>
            <p>
              Votre projet a été créé inactif. Vous pouvez maintenant le configurer, le tester ou
              l’activer depuis sa fiche.
            </p>
            {result.warnings.length > 0 ? (
              <ul>
                {result.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
            <a
              className="btn primary"
              href={`/liens/${encodeURIComponent(result.projectId)}/modifier`}
            >
              Ouvrir le projet créé
            </a>
          </div>
        </div>
      </section>
    );
  }

  const confirmed =
    confirmedPlan !== null &&
    (confirmedPlan.status === "ready" || confirmedPlan.status === "confirmed_requires_secrets");

  return (
    <section className="chatbot-config-page">
      <div className="panel" style={{ maxWidth: 960, margin: "24px auto", padding: 24 }}>
        <div className="page-head">
          <h1>Importer un projet</h1>
          <a className="btn ghost" href="/liens">
            Retour à la liste
          </a>
        </div>
        <p>
          Réutilisez un projet portable ONIR-CMS (JSON ou archive projet). Les ressources
          compatibles sont réutilisées, les dépendances manquantes sont signalées, et le projet créé
          reste inactif jusqu’à votre décision.
        </p>
        {error ? (
          <p role="alert" className="alert error">
            {error}
          </p>
        ) : null}
        <fieldset disabled={busy || pending}>
          <legend>1. Projet portable</legend>
          <label className="field">
            Format source
            <UiSelect
              value={sourceMode}
              onChange={(event) => {
                setSourceMode(event.target.value as "json" | "archive");
                resetResolution();
              }}
            >
              <option value="json">Fichier projet JSON</option>
              <option value="archive">Archive projet (.onir-project / ZIP)</option>
            </UiSelect>
          </label>
          {sourceMode === "json" ? (
            <>
              <label className="field">
                Fichier JSON{" "}
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    resetResolution();
                    setResult(null);
                    setText(await file.text());
                  }}
                />
              </label>
              <label className="field">
                Ou coller le JSON projet
                <textarea
                  rows={9}
                  spellCheck={false}
                  value={text}
                  onChange={(event) => {
                    resetResolution();
                    setResult(null);
                    setText(event.target.value);
                  }}
                />
              </label>
              {bundle !== null ? (
                <p className="hint">
                  Projet identifié : <strong>{projectLabel}</strong>
                </p>
              ) : null}
            </>
          ) : (
            <label className="field">
              Archive projet
              <input
                type="file"
                accept=".onir-project,.zip,application/zip"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  resetResolution();
                  setResult(null);
                  setArchive(new Uint8Array(await file.arrayBuffer()));
                  setArchiveName(file.name);
                }}
              />
              {archiveName ? (
                <span className="hint">
                  Projet identifié : <strong>{archiveName}</strong>
                </span>
              ) : null}
            </label>
          )}
          <p className="hint">
            Par défaut, seules la structure et la configuration sont reprises : aucune donnée privée
            (fiches owner, comptes, conversations, secrets ou consommation IA) n’est importée.
            {canImportData
              ? " Les fiches explicitement incluses dans le projet pourront être créées après vérification."
              : " Les données métier incluses resteront bloquées sans droit d’import de données."}
          </p>
          <button type="button" className="btn primary" onClick={() => void analyze()}>
            Prévisualiser
          </button>
        </fieldset>

        {analyze !== undefined && draft !== null ? (
          <div>
            <h2>2. Vérification du projet</h2>
            <p role="status">
              {draft.status === "blocked"
                ? "Import bloqué"
                : draft.status === "choices_required"
                  ? "Choix à effectuer"
                  : "Plan prêt à vérifier"}
            </p>
            <p>
              Projet identifié : <strong>{projectLabel}</strong> · Ressources réutilisées :{" "}
              {reused.size} · Ressources créées : {created.size}
            </p>
            {allIssues.length > 0 ? (
              <div>
                <h3>Dépendances manquantes ou à résoudre</h3>
                <ul>
                  {allIssues.map((issue) => (
                    <li key={`${issue.code}-${issue.path}`}>{issueLabel(issue.code)}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="hint">Aucune dépendance manquante détectée.</p>
            )}
            {choiceDecisions.length > 0 ? (
              <div>
                <h3>Choix nécessaires</h3>
                {choiceDecisions.map((decision) => (
                  <label className="field" key={decision.key}>
                    {subjectLabel(decision.subject)}
                    <UiSelect
                      value={choices[decision.key] ?? decision.allowedActions[0] ?? ""}
                      onChange={(event) => {
                        const action = event.target.value;
                        setChoices((old) => ({ ...old, [decision.key]: action }));
                        setReviewPlan(null);
                        setConfirmedPlan(null);
                      }}
                    >
                      {decision.allowedActions.map((action) => (
                        <option key={action} value={action}>
                          {actionLabel(action)}
                        </option>
                      ))}
                    </UiSelect>
                  </label>
                ))}
                <button type="button" className="btn primary" onClick={() => void submitChoices()}>
                  Valider ces choix
                </button>
              </div>
            ) : null}
            {reviewPlan?.status === "confirmation_required" ? (
              <div>
                <h3>3. Confirmation de création</h3>
                <p>
                  Le projet sera créé <strong>inactif</strong>. Les webhooks seront créés désactivés
                  et aucune activation automatique n’aura lieu.
                </p>
                <ul>
                  <li>Opérations prévues : {reviewPlan.operations?.length ?? 0}</li>
                  {reviewPlan.registration?.approvalRequired === true ? (
                    <li>Approbation des comptes requise</li>
                  ) : null}
                  {reviewPlan.registration?.twoFactorRequired === true ? (
                    <li>Double authentification requise</li>
                  ) : null}
                  {Object.entries(reviewPlan.channels ?? {}).map(([surface, channel]) => (
                    <li key={surface}>
                      Canal {surface === "page" ? "page" : "widget"} :{" "}
                      {channel.enabled ? "activé demandé" : "désactivé"} (
                      {channel.identificationMode === "registered"
                        ? "comptes inscrits"
                        : channel.identificationMode === "internal"
                          ? "espace interne"
                          : "public"}
                      )
                    </li>
                  ))}
                </ul>
                <button type="button" className="btn primary" onClick={() => void confirmPlan()}>
                  Je confirme et je prépare la création
                </button>
              </div>
            ) : null}
            {confirmed ? (
              <div>
                <h3>4. Création du projet</h3>
                {(confirmedPlan?.requiredSecretRefs ?? []).length > 0 ? (
                  <div>
                    <p>Renseignez les valeurs secrètes demandées par le projet.</p>
                    {(confirmedPlan?.requiredSecretRefs ?? []).map((ref) => (
                      <label className="field" key={ref}>
                        Valeur secrète requise
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={secretValues[ref] ?? ""}
                          onChange={(event) =>
                            setSecretValues((old) => ({ ...old, [ref]: event.target.value }))
                          }
                        />
                      </label>
                    ))}
                  </div>
                ) : null}
                <label className="field">
                  <input
                    type="checkbox"
                    checked={
                      Object.keys(secretValues).length > 0 ||
                      (confirmedPlan?.requiredSecretRefs ?? []).length === 0
                    }
                    disabled={(confirmedPlan?.requiredSecretRefs ?? []).length > 0}
                    readOnly
                  />{" "}
                  Confirmation du plan et de la création inactive
                </label>
                <button
                  type="button"
                  className="btn primary"
                  disabled={(confirmedPlan?.requiredSecretRefs ?? []).some(
                    (ref) => !secretValues[ref],
                  )}
                  onClick={() => void commitProject()}
                >
                  Créer le projet
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        {pending ? (
          <div role="status">
            <p>Résultat inconnu. La demande exacte est conservée pour éviter tout doublon.</p>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void commitProject()}
            >
              Réessayer la même demande
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
