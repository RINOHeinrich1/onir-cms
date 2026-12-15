"use client";

import { useState } from "react";
import { CharterSelect } from "@/components/ui/CharterSelect";
import { useToastOnMessage } from "@/components/ui/ToastProvider";

type OrganizationOption = { id: string; name: string };

/** Sélecteur d'organisation active (ADR-0025 §4) — POST serveur + rafraîchissement. */
export function OrganizationSwitcher({
  organizations,
  activeOrganizationId,
}: {
  organizations: OrganizationOption[];
  activeOrganizationId: string | null;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);

  if (organizations.length === 0) return null;

  const onChange = async (organizationId: string): Promise<void> => {
    if (organizationId === activeOrganizationId) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/switch-organization", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId }),
      });
      if (!response.ok) {
        const json = (await response.json()) as { error?: string };
        setError(json.error ?? "Bascule impossible");
        return;
      }
      // Rechargement complet après bascule d'organisation (ADR-0092).
      window.location.replace("/dashboard");
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setPending(false);
    }
  };

  const options = [
    ...(activeOrganizationId === null ? [{ value: "", label: "Aucune organisation" }] : []),
    ...organizations.map((organization) => ({
      value: organization.id,
      label: organization.name,
    })),
  ];

  return (
    <span className="org-switcher" title={error ?? "Changer d'organisation"}>
      <CharterSelect
        value={activeOrganizationId ?? ""}
        options={options}
        onChange={(organizationId) => void onChange(organizationId)}
        ariaLabel="Organisation active"
        disabled={pending}
      />
      {error !== null ? <span className="badge orange">{error}</span> : null}
    </span>
  );
}
