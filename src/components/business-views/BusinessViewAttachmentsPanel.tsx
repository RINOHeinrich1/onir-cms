"use client";

import { useCallback, useEffect, useState } from "react";
import { FloatingMenu } from "@/components/ui/FloatingMenu";
import { useToastOnMessage } from "@/components/ui/ToastProvider";
import type { BusinessViewParameterDefinition } from "@/domain/business-views/parameter-contract";
import {
  type AttachmentDto,
  BusinessViewAttachmentEditor,
  type ProjectOption,
} from "./BusinessViewAttachmentEditor";

type Editable = AttachmentDto & {
  exposedColumns: string[];
  parameterBindings: { parameter: string; source: string }[];
  runtimeDefaults: Record<string, unknown>;
  cacheTtlSeconds: number;
};
export function BusinessViewAttachmentsPanel({
  viewId,
  plan,
  definitions,
  parameterContractVersion,
}: {
  viewId: string;
  plan: unknown;
  definitions: readonly BusinessViewParameterDefinition[];
  parameterContractVersion?: number | undefined;
}) {
  const [attachments, setAttachments] = useState<AttachmentDto[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [editing, setEditing] = useState<Editable | null | "new">(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [changes, setChanges] = useState<
    { status: string; code: string; parameter?: string; detail?: string }[]
  >([]);
  useToastOnMessage(error);
  const columns = (() => {
    if (plan === null || typeof plan !== "object") return [];
    const env = plan as Record<string, unknown>;
    const body =
      env.plan !== null && typeof env.plan === "object"
        ? (env.plan as Record<string, unknown>)
        : env;
    return [
      ...(Array.isArray(body.select)
        ? body.select
            .map((item) => (item as { alias?: string }).alias)
            .filter((v): v is string => typeof v === "string")
        : []),
      ...(Array.isArray(body.metrics)
        ? body.metrics
            .map((item) => (item as { alias?: string }).alias)
            .filter((v): v is string => typeof v === "string")
        : []),
    ];
  })();
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [a, p] = await Promise.all([
        fetch(`/api/business-views/${viewId}/attachments`, { cache: "no-store" }),
        fetch("/api/links", { cache: "no-store" }),
      ]);
      const aj = (await a.json()) as { attachments?: AttachmentDto[]; error?: string };
      if (!a.ok) throw new Error(aj.error ?? "Chargement impossible");
      setAttachments(aj.attachments ?? []);
      if (p.ok) {
        const pj = (await p.json()) as {
          links?: { id: string; label?: string; name?: string; title?: string }[];
        };
        setProjects(
          (pj.links ?? []).map((l) => ({ id: l.id, label: l.label ?? l.name ?? l.title ?? l.id })),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Chargement impossible");
    } finally {
      setLoading(false);
    }
  }, [viewId]);
  useEffect(() => {
    // Un changement de version de contrat recharge aussi la liste.
    void parameterContractVersion;
    void load();
  }, [load, parameterContractVersion]);
  async function revalidate(item: AttachmentDto): Promise<void> {
    const r = await fetch(`/api/business-views/${viewId}/attachments/${item.id}/revalidate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const j = (await r.json()) as {
      error?: string;
      errors?: string[];
      changes?: { status: string; code: string; parameter?: string }[];
    };
    setChanges(j.changes ?? []);
    if (r.ok) await load();
    else
      setError(
        `${j.error ?? "Revalidation impossible"}${(j.errors ?? []).length > 0 ? ` : ${(j.errors ?? []).join(" · ")}` : ""}`,
      );
  }
  async function toggle(item: AttachmentDto): Promise<void> {
    const r = await fetch(`/api/business-views/${viewId}/attachments/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !item.enabled }),
    });
    if (r.ok) await load();
    else setError("Action impossible");
  }
  function openEdit(item: AttachmentDto): void {
    setEditing({ ...item });
  }
  return (
    <section style={{ display: "grid", gap: "0.75rem" }}>
      <div className="tools" style={{ justifyContent: "space-between", margin: 0 }}>
        <h4 style={{ margin: 0 }}>Diffusion</h4>
        <button type="button" className="btn small" onClick={() => setEditing("new")}>
          Utiliser dans un projet IA
        </button>
      </div>
      {error !== null ? <p className="alert error">{error}</p> : null}
      {attachments.some((item) => item.contractStatus === "needs_validation") ? (
        <p className="alert">
          Le contrat de paramètres de certaines vues a évolué. Vérifiez la configuration avant de
          réactiver l’attachement.
        </p>
      ) : null}
      {loading ? (
        <p className="hint">Chargement des attachements…</p>
      ) : attachments.length === 0 ? (
        <p className="hint">Cette vue n’est utilisée dans aucun projet IA.</p>
      ) : (
        <ul className="data-fiche-list">
          {attachments.map((item) => (
            <li key={item.id} className="data-fiche-card">
              <div className="data-fiche-main">
                <div className="data-fiche-card-body">
                  <div className="data-fiche-card-head">
                    <h3>{item.projectName}</h3>
                    <div className="data-fiche-badges">
                      <span className={`badge ${item.enabled ? "" : "muted"}`}>
                        {item.enabled ? "Actif" : "Désactivé"}
                      </span>
                      <span
                        className={`badge ${item.contractStatus === "compatible" ? "" : item.contractStatus === "needs_validation" ? "orange" : "danger"}`}
                      >
                        {item.contractStatus === "compatible"
                          ? "Contrat compatible"
                          : item.contractStatus === "needs_validation"
                            ? "À revalider"
                            : "Incompatible"}
                      </span>
                    </div>
                  </div>
                  <div className="data-fiche-badges" style={{ marginTop: "0.4rem" }}>
                    {item.surfaces.map((s) => (
                      <span key={s} className="badge muted">
                        {s === "page" ? "Page" : s === "widget" ? "Widget" : "Assistant IA"}
                      </span>
                    ))}
                    <span className="badge muted">{item.exposedColumnsCount} colonne(s)</span>
                    <span className="badge muted">{item.parameterCount} paramètre(s)</span>
                  </div>
                </div>
              </div>
              <div className="data-fiche-actions">
                <FloatingMenu label={`Actions pour ${item.projectName}`}>
                  <button type="button" onClick={() => openEdit(item)}>
                    Modifier
                  </button>
                  {item.contractStatus === "needs_validation" && (
                    <button
                      type="button"
                      onClick={() =>
                        void revalidate(item).catch(() => setError("Revalidation indisponible."))
                      }
                    >
                      Revalider le contrat
                    </button>
                  )}
                  <button type="button" onClick={() => void toggle(item)}>
                    {item.enabled ? "Désactiver" : "Activer"}
                  </button>
                </FloatingMenu>
              </div>
            </li>
          ))}
        </ul>
      )}
      {changes.length > 0 ? (
        <div
          className="alert"
          role="status"
          aria-live="polite"
          style={{ display: "grid", gap: "0.35rem" }}
        >
          <strong>Changements détectés sur le contrat</strong>
          {changes.map((c) => (
            <span key={`${c.code}-${c.parameter ?? ""}`}>
              {c.parameter !== undefined ? `${c.parameter} : ` : ""}
              {(
                {
                  PARAMETER_REMOVED: "Paramètre supprimé",
                  PARAMETER_ADDED: "Paramètre ajouté",
                  RUNTIME_DEFAULT_CHANGED: "Valeur par défaut modifiée",
                  SOURCE_ADDED: "Source autorisée ajoutée",
                  SOURCE_REMOVED: "Source retirée",
                  TYPE_CHANGED: "Type modifié",
                  REQUIRED_TIGHTENED: "Paramètre devenu obligatoire",
                  REQUIRED_RELAXED: "Paramètre devenu optionnel",
                  NULLABLE_RELAXED: "Valeur vide autorisée",
                  NULLABLE_TIGHTENED: "Valeur vide interdite",
                  OPTION_ADDED: "Option ajoutée",
                  OPTION_REMOVED: "Option supprimée",
                  OPTION_METADATA_CHANGED: "Libellé d’option modifié",
                  MAPPING_CHANGED: "Mapping modifié",
                  BOUND_RELAXED: "Borne élargie",
                  BOUND_TIGHTENED: "Borne resserrée",
                  METADATA_CHANGED: "Libellé modifié",
                  SENSITIVE_CHANGED: "Sensibilité modifiée",
                  RUNTIME_DEFAULT_ADDED: "Valeur par défaut ajoutée",
                  DEFAULT_UNKNOWN_PARAMETER: "Défaut sur paramètre inconnu",
                  DEFAULT_FOR_REMOVED_PARAMETER: "Défaut sur paramètre supprimé",
                } as Record<string, string>
              )[c.code] ?? c.code}
            </span>
          ))}
        </div>
      ) : null}
      {editing !== null ? (
        <BusinessViewAttachmentEditor
          viewId={viewId}
          projects={projects}
          definitions={definitions}
          columns={columns}
          existing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      ) : null}
    </section>
  );
}
