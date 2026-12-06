import type { FicheCollecte, FicheCollecteInput } from "@/domain/entities/fiche-collecte";

export type FicheCollecteVersion = FicheCollecteInput & {
  id: string;
  ficheCollecteId: string;
  version: number;
  createdBy: string | null;
  createdAt: string;
};

export interface FicheCollecteRepository {
  list(organizationId: string): Promise<FicheCollecte[]>;
  findById(organizationId: string, id: string): Promise<FicheCollecte | null>;
  findByKey(organizationId: string, key: string): Promise<FicheCollecte | null>;
  create(
    organizationId: string,
    input: FicheCollecteInput,
    createdBy: string | null,
  ): Promise<FicheCollecte>;
  /** Crée une nouvelle version immuable et met à jour la fiche courante. */
  updateVersion(
    organizationId: string,
    id: string,
    input: FicheCollecteInput,
    createdBy: string | null,
  ): Promise<FicheCollecte | null>;
  /** Met à jour uniquement la stratégie de récupération (ADR-0141). */
  setRetrieval(
    organizationId: string,
    id: string,
    retrieval: NonNullable<FicheCollecte["retrieval"]>,
  ): Promise<FicheCollecte | null>;
  setDefaultScope(
    organizationId: string,
    id: string,
    scopeMode: NonNullable<FicheCollecte["defaultScopeMode"]>,
    chatLinkIds: string[],
  ): Promise<FicheCollecte | null>;
  listVersions(organizationId: string, id: string): Promise<FicheCollecteVersion[]>;
  findVersion(
    organizationId: string,
    id: string,
    version: number,
  ): Promise<FicheCollecteVersion | null>;
  delete(organizationId: string, id: string): Promise<boolean>;
}

/** Un bundle est créé dans une transaction unique, versions et réglages compris. */
export type FicheModelImportEntry = {
  input: FicheCollecteInput;
  retrieval: FicheCollecte["retrieval"] | null;
  defaultScopeMode: "global" | "none";
};
export interface FicheModelBundleWriter {
  createBundle(
    organizationId: string,
    entries: FicheModelImportEntry[],
    createdBy: string,
  ): Promise<FicheCollecte[]>;
}
