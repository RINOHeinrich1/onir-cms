import { AsyncLocalStorage } from "node:async_hooks";

export type FicheAccessContext =
  | { kind: "registered"; organizationId: string; linkId: string; appUserId: string }
  | { kind: "backoffice"; organizationId: string };

const globalStorage = globalThis as typeof globalThis & {
  __onirFicheAccessStorage?: AsyncLocalStorage<FicheAccessContext | undefined>;
};
const storage =
  globalStorage.__onirFicheAccessStorage ??
  (globalStorage.__onirFicheAccessStorage = new AsyncLocalStorage<
    FicheAccessContext | undefined
  >());

/** This is an internal server capability, not a value accepted from request bodies. */
export function withFicheAccess<T>(context: FicheAccessContext | undefined, run: () => T): T {
  return storage.run(context, run);
}

export function verifiedFicheAccessFor(organizationId: string): FicheAccessContext | undefined {
  const context = storage.getStore();
  return context?.organizationId === organizationId ? context : undefined;
}

export function verifiedRegisteredAppUserIdFor(
  organizationId: string,
  linkId: string,
): string | null {
  const context = verifiedFicheAccessFor(organizationId);
  return context?.kind === "registered" && context.linkId === linkId ? context.appUserId : null;
}

export function ficheAccessFor(organizationId: string): FicheAccessContext | undefined {
  const context = verifiedFicheAccessFor(organizationId);
  if (context?.kind === "registered" && process.env.ONIR_FICHE_OWNERSHIP !== "true")
    return undefined;
  return context;
}
