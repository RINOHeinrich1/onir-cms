/** ADR-0197 M02 — transport minimal, sans identifiants de principal ni credentials. */
export type AccountProfileValue = string | number | boolean | null | string[];

export type AccountProfileField = {
  name: string;
  label: string;
  type: string;
  required: boolean;
  editable: boolean;
  options?: string[];
  requiredIf?: { field: string; equals: string };
  /** Absent != null != chaîne vide. Les ressources privées ne sont jamais retournées. */
  value?: AccountProfileValue;
  present: boolean;
};

export type AccountProfile = {
  nom: string;
  prenom: string;
  email: string;
  revision: string;
  modelVersion: number | null;
  fields: AccountProfileField[];
};

export type AccountProfilePatch = {
  revision: string;
  nom?: string;
  prenom?: string;
  profileData?: Record<string, AccountProfileValue>;
};

export type AccountProfileResult =
  | { status: "ok"; profile: AccountProfile }
  | { status: "error"; code: string; message: string };

export function profileRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function safeProfileKey(key: string): boolean {
  return (
    key.length > 0 && key.length <= 200 && !["__proto__", "constructor", "prototype"].includes(key)
  );
}

export function profileValue(value: unknown): value is AccountProfileValue {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    (Array.isArray(value) && value.length <= 200 && value.every((item) => typeof item === "string"))
  );
}

/** Utilisé aussi par le parser iframe. Aucun acteur/modèle/email dans le patch. */
export function parseAccountProfilePatch(input: unknown): AccountProfilePatch | null {
  if (
    !profileRecord(input) ||
    Object.keys(input).some((key) => !["revision", "nom", "prenom", "profileData"].includes(key)) ||
    typeof input.revision !== "string" ||
    !/^[a-f0-9]{64}$/.test(input.revision)
  )
    return null;
  const patch: AccountProfilePatch = { revision: input.revision };
  for (const key of ["nom", "prenom"] as const) {
    if (!Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (typeof value !== "string" || value.length > 200) return null;
    patch[key] = value;
  }
  if (Object.hasOwn(input, "profileData")) {
    if (!profileRecord(input.profileData)) return null;
    const entries = Object.entries(input.profileData);
    if (entries.length > 200) return null;
    const data: Record<string, AccountProfileValue> = {};
    for (const [key, value] of entries) {
      if (!safeProfileKey(key) || !profileValue(value)) return null;
      // Limite explicite du transport (le modèle garde ses propres contraintes).
      const encoded = JSON.stringify(value);
      if (encoded === undefined || encoded.length > 20_000) return null;
      data[key] = value;
    }
    patch.profileData = data;
  }
  return patch;
}
