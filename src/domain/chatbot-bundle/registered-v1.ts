/** Temporary compatibility guard: V1 cannot represent registered account policies. */
export const REGISTERED_BUNDLE_V1_CODE = "registered_bundle_v1_unsupported";
export const REGISTERED_BUNDLE_V1_MESSAGE =
  "Le format V1 ne peut pas conserver la sécurité et le profil des comptes inscrits. Importation ou exportation indisponible pour ce projet.";

export function registeredBundleV1Issues(channels: {
  page: { identificationMode: string };
  widget: { identificationMode: string };
}): { code: string; path: string }[] {
  return (["page", "widget"] as const)
    .filter((surface) => channels[surface].identificationMode === "registered")
    .map((surface) => ({
      code: REGISTERED_BUNDLE_V1_CODE,
      path: `/chatbot/channels/${surface}/identificationMode`,
    }));
}
