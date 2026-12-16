"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";

type Registration = {
  id: string;
  linkId: string;
  linkLabel: string;
  active: boolean;
  expiresAt: string | null;
  deactivatedAt: string | null;
  source: string;
};

export function AppUserRegistrationsModal({
  appUser,
  onClose,
}: {
  appUser: { id: string; nom: string; prenom: string };
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Registration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/app-users/${appUser.id}/registrations`);
        const json = (await response.json()) as { registrations?: Registration[]; error?: string };
        if (!response.ok) throw new Error(json.error ?? "Chargement impossible");
        if (!cancelled) setRows(json.registrations ?? []);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Chargement impossible");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [appUser.id]);

  const update = async (
    registration: Registration,
    patch: { active?: boolean; expiresAt?: string | null },
  ): Promise<void> => {
    setPendingId(registration.id);
    setError(null);
    try {
      const response = await fetch(`/api/app-user-registrations/${registration.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = (await response.json()) as { registration?: Registration; error?: string };
      if (!response.ok || json.registration === undefined) {
        throw new Error(json.error ?? "Mise à jour impossible");
      }
      setRows((current) =>
        current.map((row) => (row.id === registration.id ? { ...row, ...json.registration } : row)),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Mise à jour impossible");
    } finally {
      setPendingId(null);
    }
  };

  const name = `${appUser.nom} ${appUser.prenom}`.trim() || appUser.nom;

  return (
    <Modal title={`Inscriptions de ${name}`} onClose={onClose}>
      {loading ? (
        <p className="hint">Chargement des inscriptions…</p>
      ) : rows.length === 0 ? (
        <p className="hint">Aucune inscription à une application pour cet utilisateur.</p>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>Application</th>
                <th>Statut</th>
                <th>Expiration</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((registration) => {
                const expired =
                  registration.expiresAt !== null &&
                  new Date(registration.expiresAt).getTime() <= Date.now();
                const status = !registration.active
                  ? registration.deactivatedAt === null
                    ? "En attente"
                    : "Désactivée"
                  : expired
                    ? "Expirée"
                    : "Active";
                return (
                  <tr key={registration.id}>
                    <td data-label="Application">{registration.linkLabel}</td>
                    <td data-label="Statut">
                      <span
                        className={
                          status === "Active"
                            ? "badge success"
                            : status === "En attente"
                              ? "badge warn"
                              : "badge muted"
                        }
                      >
                        {status}
                      </span>
                    </td>
                    <td data-label="Expiration">
                      <input
                        type="date"
                        value={registration.expiresAt?.slice(0, 10) ?? ""}
                        onChange={(event) =>
                          void update(registration, {
                            expiresAt:
                              event.target.value === ""
                                ? null
                                : new Date(`${event.target.value}T23:59:59`).toISOString(),
                          })
                        }
                        disabled={pendingId === registration.id}
                        aria-label={`Date d’expiration pour ${registration.linkLabel}`}
                      />
                    </td>
                    <td data-label="Actions" className="cell-actions">
                      <button
                        type="button"
                        className={registration.active ? "btn ghost small" : "btn small"}
                        disabled={pendingId === registration.id}
                        onClick={() => void update(registration, { active: !registration.active })}
                      >
                        {registration.active ? "Désactiver" : "Activer"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {error === null ? null : <p className="alert error">{error}</p>}
    </Modal>
  );
}
