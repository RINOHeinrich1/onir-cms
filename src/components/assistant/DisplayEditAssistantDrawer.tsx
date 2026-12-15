"use client";

import { useEffect, useRef, useState } from "react";
import type { TemplateEditExecutionEvent } from "@/application/use-cases/visual-templates/template-edit-events";
import { Modal } from "@/components/ui/Modal";
import type { TemplateEditSession } from "@/domain/template-edit-session";
import type { TemplateEditCandidate } from "@/domain/template-edit-target";
import type { TemplateParamValues } from "@/domain/template-params";
import type { DisplayAssistantContext } from "./DisplayAssistantProvider";
import { ExecutionTimeline } from "./ExecutionTimeline";
import { PlanProposal } from "./PlanProposal";

type SendResponse = { session: TemplateEditSession };
type ApplyResponse = { session: TemplateEditSession; values: TemplateParamValues };
type ErrorResponse = { error?: string };

async function readJson<T>(response: Response): Promise<T> {
  const json = (await response.json().catch(() => ({}))) as T & ErrorResponse;
  if (!response.ok) throw new Error(json.error ?? "Une erreur est survenue");
  return json;
}

function targetKey(candidate: TemplateEditCandidate): string {
  return `${candidate.collection}:${candidate.itemId}`;
}

export function DisplayEditAssistantDrawer({
  context,
  onClose,
  inline = false,
}: {
  context: DisplayAssistantContext;
  onClose: () => void;
  inline?: boolean;
}) {
  const [session, setSession] = useState<TemplateEditSession | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<TemplateEditExecutionEvent[]>([]);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [previewApplied, setPreviewApplied] = useState(false);
  const paramsRef = useRef(context.params);
  paramsRef.current = context.params;
  const base = `/api/links/${context.linkId}/ai-edit/sessions`;
  const hasSelection = context.selectedRegion !== null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: callbacks are stable through refs/state; adding context object would refetch sessions on every render
  useEffect(() => {
    if (!hasSelection) {
      setSession(null);
      setBusy(false);
      setStep(1);
      return;
    }
    let cancelled = false;
    setBusy(true);
    setError(null);
    fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ surface: context.surface, params: paramsRef.current }),
    })
      .then(readJson<SendResponse>)
      .then((json) => {
        if (cancelled) return;
        setSession(json.session);
        const last = [...json.session.state.messages]
          .reverse()
          .find((message) => message.role === "assistant");
        if (json.session.state.pendingProposal !== null && last?.proposal !== undefined) {
          setStep(3);
          const pendingValues = json.session.state.pendingValues ?? null;
          if (pendingValues !== null) {
            context.onApply(pendingValues);
            setPreviewApplied(true);
          } else void preview(json.session);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Session indisponible");
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [base, context.surface, hasSelection]);

  useEffect(() => {
    if (hasSelection && step === 1) setStep(2);
  }, [hasSelection, step]);

  useEffect(() => {
    setStep(context.selectedRegion === null ? 1 : 2);
    setInput("");
    setError(null);
    setEvents([]);
    setPreviewApplied(false);
  }, [context.selectedRegion]);

  const send = async (message: string): Promise<void> => {
    if (session === null || busy || message.trim() === "") return;
    setBusy(true);
    setError(null);
    setEvents([]);
    context.onCancelPreview();
    setPreviewApplied(false);
    try {
      const response = await fetch(`${base}/${session.id}/messages/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          params: context.params,
          selection: context.selectedRegion,
          surface: context.surface,
        }),
      });
      if (!response.ok || response.body === null) {
        const json = (await response.json().catch(() => ({}))) as ErrorResponse;
        throw new Error(json.error ?? "Flux d’édition indisponible");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalSession: TemplateEditSession | null = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let split = buffer.indexOf("\n\n");
        while (split >= 0) {
          const block = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          let eventName = "message";
          let data = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (data !== "") {
            const parsed = JSON.parse(data) as unknown;
            if (eventName === "step") {
              setEvents((current) => [...current, parsed as TemplateEditExecutionEvent]);
            } else if (eventName === "session") {
              finalSession = parsed as TemplateEditSession;
            } else if (eventName === "error") {
              const err = parsed as ErrorResponse;
              throw new Error(err.error ?? "Erreur d’édition");
            }
          }
          split = buffer.indexOf("\n\n");
        }
      }
      if (finalSession === null) throw new Error("Session finale absente");
      setSession(finalSession);
      setInput("");
      setStep(3);
      setPreviewApplied(false);
      const last = [...finalSession.state.messages]
        .reverse()
        .find((message) => message.role === "assistant");
      if (finalSession.state.pendingProposal !== null && last?.proposal !== undefined) {
        const pendingValues = finalSession.state.pendingValues ?? null;
        if (pendingValues !== null) {
          context.onApply(pendingValues);
          setPreviewApplied(true);
        } else void preview(finalSession);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Réponse indisponible");
    } finally {
      setBusy(false);
    }
  };

  const chooseCandidate = (candidate: TemplateEditCandidate): void => {
    void send(`Je veux modifier « ${candidate.label} »`);
  };

  const preview = async (target?: TemplateEditSession): Promise<void> => {
    const active = target ?? session;
    if (active === null || applying) return;
    setApplying(true);
    setError(null);
    try {
      const json = await readJson<ApplyResponse>(
        await fetch(`${base}/${active.id}/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ params: context.params, surface: context.surface }),
        }),
      );
      context.onApply(json.values);
      setSession(json.session);
      setPreviewApplied(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Aperçu impossible");
    } finally {
      setApplying(false);
    }
  };

  const save = async (): Promise<void> => {
    if (saving || session === null) return;
    setSaving(true);
    setError(null);
    try {
      await context.onSave();
      await discardPending(currentProposalMessage?.id);
      await fetch(`${base}/${session.id}/saved`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ params: context.params, surface: context.surface }),
      }).catch(() => undefined);
      setStep(4);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enregistrement impossible");
    } finally {
      setSaving(false);
    }
  };

  const discardPending = async (proposalMessageId?: string): Promise<void> => {
    if (session === null) return;
    await fetch(`${base}/${session.id}/discard`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        params: context.params,
        surface: context.surface,
        ...(proposalMessageId === undefined ? {} : { proposalMessageId }),
      }),
    }).catch(() => undefined);
  };

  const cancelProposal = (): void => {
    context.onCancelPreview();
    setPreviewApplied(false);
    setInput("");
    setStep(2);
    void discardPending(currentProposalMessage?.id);
  };

  const copyAudit = async (): Promise<void> => {
    if (session === null || copying) return;
    setCopying(true);
    setError(null);
    try {
      const json = await readJson<{ sessionId: string; events: unknown[] }>(
        await fetch(`${base}/${session.id}/audit`),
      );
      await navigator.clipboard.writeText(JSON.stringify(json, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_500);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Copie impossible");
    } finally {
      setCopying(false);
    }
  };

  const restart = async (): Promise<void> => {
    if (session === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      await fetch(`${base}/${session.id}`, { method: "DELETE" });
      const json = await readJson<SendResponse>(
        await fetch(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ surface: context.surface, params: paramsRef.current }),
        }),
      );
      setSession(json.session);
      setEvents([]);
      setInput("");
      setStep(2);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Réinitialisation impossible");
    } finally {
      setBusy(false);
    }
  };

  const messages = session?.state.messages ?? [];
  const lastAssistantMessage = [...messages]
    .reverse()
    .find((message) => message.role === "assistant");
  const currentProposalMessage =
    session !== null &&
    session.state.pendingProposal !== null &&
    lastAssistantMessage?.proposal !== undefined
      ? lastAssistantMessage
      : undefined;

  const steps = [
    { id: 1, label: "Partie" },
    { id: 2, label: "Demande" },
    { id: 3, label: "Proposition" },
  ] as const;

  const content = (
    <>
      <ol
        aria-label="Étapes de modification"
        style={{
          display: "flex",
          gap: 8,
          listStyle: "none",
          padding: 0,
          margin: "0 0 16px",
          flexWrap: "wrap",
        }}
      >
        {steps.map((entry) => (
          <li
            key={entry.id}
            aria-current={step === entry.id ? "step" : undefined}
            style={{
              padding: "4px 8px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: step === entry.id ? 700 : 500,
              background: step === entry.id ? "var(--accent)" : "transparent",
              color: step === entry.id ? "#fff" : "inherit",
              border: "1px solid var(--border)",
            }}
          >
            {entry.id}. {entry.label}
          </li>
        ))}
      </ol>

      {error === null ? null : (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}

      {step === 1 ? (
        <section aria-label="Sélection de la partie">
          <p role="status" className="hint">
            Sélectionnez la partie à éditer par IA, je ne peux modifier que les parties éditables du
            template.
          </p>
          {hasSelection ? (
            <>
              <p>
                Partie sélectionnée : <strong>{context.selectedRegion}</strong>
              </p>
              <button type="button" className="btn primary" onClick={() => setStep(2)}>
                Continuer vers la demande
              </button>
            </>
          ) : null}
        </section>
      ) : null}

      {step === 2 ? (
        <section aria-label="Demande de modification">
          <p className="hint">
            Partie sélectionnée : <strong>{context.selectedRegion}</strong>
          </p>
          {session === null ? (
            <p className="hint">
              {busy
                ? "Préparation de la session…"
                : "Sélectionnez une partie éditable du template."}
            </p>
          ) : (
            <form
              className="display-assistant-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void send(input);
              }}
            >
              <label className="field">
                Demande de modification
                <textarea
                  rows={4}
                  value={input}
                  placeholder="Décrivez la modification à apporter à la partie sélectionnée"
                  onChange={(event) => setInput(event.target.value)}
                />
              </label>
              <button
                type="submit"
                className="btn primary"
                disabled={busy || input.trim() === "" || !hasSelection}
              >
                {busy ? "Étude de faisabilité…" : "Étudier la faisabilité"}
              </button>
            </form>
          )}
        </section>
      ) : null}

      {step === 3 && session !== null ? (
        <section aria-label="Étude de faisabilité">
          {busy ? <p className="hint">L’assistant étudie la faisabilité de la demande…</p> : null}
          {lastAssistantMessage === undefined ? (
            <p className="hint">Aucune réponse d’analyse pour le moment.</p>
          ) : (
            <div>
              <h3>Réponse de l’assistant</h3>
              <p>{lastAssistantMessage.content}</p>
            </div>
          )}
          {currentProposalMessage?.proposal === undefined ? (
            <form
              className="display-assistant-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void send(input);
              }}
            >
              <label className="field">
                Répondre à la question
                <textarea
                  rows={3}
                  value={input}
                  placeholder="Précisez votre réponse pour continuer"
                  onChange={(event) => setInput(event.target.value)}
                />
              </label>
              <button
                type="submit"
                className="btn primary"
                disabled={busy || input.trim() === "" || !hasSelection}
              >
                {busy ? "Analyse…" : "Répondre"}
              </button>
            </form>
          ) : (
            <>
              {applying ? <p className="hint">Préparation de l’aperçu de la proposition…</p> : null}
              {previewApplied ? (
                <PlanProposal
                  proposal={currentProposalMessage.proposal}
                  candidate={currentProposalMessage.candidate}
                  applying={applying}
                  onApply={() => void save()}
                  onCancel={() => cancelProposal()}
                  applyLabel="Enregistrer"
                  cancelLabel="Annuler"
                />
              ) : null}
            </>
          )}
          {lastAssistantMessage?.candidates === undefined ? null : (
            <div className="display-assistant-choices">
              {lastAssistantMessage.candidates.map((candidate) => (
                <button
                  key={targetKey(candidate)}
                  type="button"
                  className="btn ghost small"
                  onClick={() => chooseCandidate(candidate)}
                >
                  {candidate.label}
                </button>
              ))}
            </div>
          )}
          <div className="display-assistant-actions" style={{ marginTop: 12 }}>
            <button type="button" className="btn ghost small" onClick={() => cancelProposal()}>
              Reformuler la demande
            </button>
            <button
              type="button"
              className="btn ghost small"
              disabled={copying}
              onClick={() => void copyAudit()}
            >
              {copied ? "Copié" : copying ? "Copie…" : "Copier l’audit"}
            </button>
          </div>
          <ExecutionTimeline events={events} />
        </section>
      ) : null}

      {step === 4 && session !== null ? (
        <section aria-label="Modifications enregistrées">
          <p role="status">
            Les modifications ont été enregistrées pour la partie{" "}
            <strong>{context.selectedRegion}</strong>.
          </p>
          <button type="button" className="btn ghost small" onClick={() => void restart()}>
            Nouvelle demande
          </button>
        </section>
      ) : null}
    </>
  );
  if (inline) return <div className="display-ai-inline-panel">{content}</div>;
  return (
    <Modal
      title="Modification par IA"
      onClose={onClose}
      overlayClassName="assistant-drawer-overlay"
      dialogClassName="display-assistant-drawer"
      bodyClassName="display-assistant-drawer-body"
    >
      {content}
    </Modal>
  );
}
