// Fixed text only. Never return local identifiers, draft values or internal errors.
const guidance = [
  [
    [
      "binding_fiche_mapping_invalid",
      "binding_fiche_compile_failed",
      "template_binding_contract_incompatible",
    ],
    "Les champs de la fiche ne correspondent plus à la présentation. Revérifiez le modèle visuel ou choisissez un modèle avec les mêmes données.",
  ],
  [
    ["template_unavailable", "template_channel_incompatible", "template_parameters_incompatible"],
    "Le modèle visuel ou ses réglages ne sont plus utilisables. Vérifiez la version installée et la présentation choisie.",
  ],
  [
    [
      "binding_view_attachment_unavailable",
      "binding_view_parameter_conflict",
      "view_visualization_shape_invalid",
      "attachment_native_policy_invalid",
    ],
    "L’indicateur ne peut pas être affiché. Vérifiez ses paramètres, les colonnes exposées et le canal choisi.",
  ],
  [
    [
      "model_unavailable",
      "model_version_missing",
      "source_model_unavailable",
      "binding_fiche_model_unavailable",
    ],
    "Une fiche nécessaire est inaccessible. Vérifiez le modèle de fiches, sa version et vos droits avant de reprendre.",
  ],
  [
    ["organization_storage_quota_exceeded"],
    "L’espace disponible est insuffisant. Libérez du stockage puis revérifiez le plan.",
  ],
  [
    [
      "model_owner_feature_unavailable",
      "channel_privacy_incompatible",
      "channel_identification_incompatible",
    ],
    "Les accès demandés ne sont pas disponibles. Vérifiez les règles de confidentialité et d’identification avec votre administrateur.",
  ],
  [
    [
      "source_advanced_retrieval_pilot_unavailable",
      "source_advanced_retrieval_surface_unavailable",
    ],
    "La recherche avancée demandée est indisponible. Vérifiez son activation pour votre organisation et le canal choisi.",
  ],
] as const;
export function reviewGuidance(diagnostics: readonly { code: string; kind: string }[]) {
  const codes = new Set(diagnostics.filter((d) => d.kind === "blocking").map((d) => d.code));
  return (
    guidance.find(([matches]) => matches.some((code) => codes.has(code)))?.[1] ??
    "Le plan ne peut pas être validé. Vérifiez les ressources et les accès de votre organisation, puis revérifiez le plan. Votre préparation est conservée."
  );
}
