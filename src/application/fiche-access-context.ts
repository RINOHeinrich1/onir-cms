import { AsyncLocalStorage } from "node:async_hooks";

export type FicheAccessContext =
  | { kind: "registered"; organizationId: string; linkId: string; appUserId: string }
  | { kind: "backoffice"; organizationId: string };

const storage = new AsyncLocalStorage<FicheAccessContext | undefined>();

/** This is an internal server capability, not a value accepted from request bodies. */
export function withFicheAccess<T>(context: FicheAccessContext | undefined, run: () => T): T {
  return storage.run(context, run);
}

export function ficheAccessFor(organizationId: string): FicheAccessContext | undefined {
  const context = storage.getStore();
  if (context?.organizationId !== organizationId) return undefined;
  if (context.kind === "registered" && process.env.ONIR_FICHE_OWNERSHIP !== "true")
    return undefined;
  return context;
}
