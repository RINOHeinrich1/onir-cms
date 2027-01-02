"use client";
import { AppProfileModelField } from "@/components/links/AppProfileModelField";
import { UiSelect } from "@/components/ui/UiSelect";

import type {
  ActiveLinkIdentificationMode,
  ChatLinkSurface,
  ChatLinkType,
} from "@/domain/entities/chat";
import type { TemplateUsecase } from "@/domain/entities/visual-template";
import type { TemplateParamValues } from "@/domain/template-params";
import { WIDGET_POSITIONS, type WidgetPosition } from "@/domain/widget";
import { TemplateParamsFields } from "./TemplateParamsFields";
import type { ConfidentialiteOption, VisualTemplateOption } from "./types";
import {
  editorForSelection,
  filterTemplatesForUsecase,
  mergeParamsForSelection,
  paramsSchemaForSelection,
  parseVisualTemplateSelection,
  selectedTemplateVersion,
  widgetDisplayForSelection,
} from "./visual-template-selection";

export type ChannelDraft = {
  enabled: boolean;
  identificationMode: ActiveLinkIdentificationMode;
  confidentialiteId: string;
  visualTemplate: string;
  params: TemplateParamValues;
  widgetPosition: WidgetPosition;
};

export type ChannelDrafts = Record<ChatLinkSurface, ChannelDraft>;

type Props = {
  value: ChannelDrafts;
  onChange: (next: ChannelDrafts) => void;
  active: ChatLinkSurface;
  onActiveChange: (channel: ChatLinkSurface) => void;
  type: ChatLinkType;
  compact?: boolean;
  visualTemplates: VisualTemplateOption[];
  usecaseFilter?: TemplateUsecase | null;
  aiEnabled?: boolean;
  aiAvailable?: boolean;
  confidentialites: ConfidentialiteOption[];
  registrationRequiresApproval?: boolean;
  registrationTwoFactorRequired?: boolean;
  profileModelId?: string;
  onProfileModelChange?: (value: string) => void;
  onRegistrationSettingsChange?: (next: {
    registrationRequiresApproval: boolean;
    registrationTwoFactorRequired: boolean;
  }) => void;
};

const LABELS: Record<ChatLinkSurface, string> = {
  page: "Page publique",
  widget: "Widget intégrable",
};

/** Édition des deux canaux de diffusion, avec une configuration indépendante. */
export function LinkChannelsFields({
  value,
  onChange,
  active,
  onActiveChange,
  type,
  compact = false,
  visualTemplates,
  usecaseFilter = null,
  aiEnabled = true,
  aiAvailable = true,
  confidentialites,
  registrationRequiresApproval = false,
  registrationTwoFactorRequired = false,
  profileModelId = "",
  onProfileModelChange,
  onRegistrationSettingsChange,
}: Props) {
  const draft = value[active];
  const paramsSchema = paramsSchemaForSelection(visualTemplates, draft.visualTemplate);
  const selectedEditor = editorForSelection(visualTemplates, draft.visualTemplate);
  const widgetDisplay = widgetDisplayForSelection(visualTemplates, draft.visualTemplate);
  const usecaseFiltered = filterTemplatesForUsecase(visualTemplates, usecaseFilter ?? null);
  const widgetAllowed = aiAvailable !== false && aiEnabled !== false;
  const visibleChannels: ChatLinkSurface[] = widgetAllowed ? ["page", "widget"] : ["page"];
  const selectedVersion = selectedTemplateVersion(visualTemplates, draft.visualTemplate);
  const allowedIdentificationModes: ActiveLinkIdentificationMode[] =
    selectedVersion?.identificationModes ?? [
      "contact",
      "anonymous",
      "otp",
      "internal",
      "registered",
    ];
  const selectableTemplates =
    active === "widget"
      ? usecaseFiltered.filter((item) => item.versions.some((version) => version.widget !== null))
      : usecaseFiltered;
  const selectedNotSelectable =
    draft.visualTemplate !== "" &&
    !selectableTemplates.some((item) =>
      item.versions.some(
        (entry) =>
          `${item.id}@${entry.version}` === draft.visualTemplate &&
          (active !== "widget" || entry.widget !== null),
      ),
    );
  const selectedOutsideUsecase =
    selectedNotSelectable &&
    usecaseFilter !== null &&
    visualTemplates.some((item) =>
      item.versions.some(
        (entry) =>
          `${item.id}@${entry.version}` === draft.visualTemplate &&
          (active !== "widget" || entry.widget !== null),
      ),
    );

  const setDraft = (patch: Partial<ChannelDraft>): void => {
    onChange({ ...value, [active]: { ...draft, ...patch } });
  };

  const toggle = (channel: ChatLinkSurface, enabled: boolean): void => {
    if (channel === "widget" && !widgetAllowed) return;
    if (channel === "widget" && enabled && value.page.identificationMode === "internal") return;
    const nextDraft: ChannelDraft = {
      ...value[channel],
      enabled,
      ...(channel === "widget" && type === "standard"
        ? { identificationMode: "anonymous" as const }
        : {}),
    };
    const nextValue = { ...value, [channel]: nextDraft };
    if (
      channel === "widget" &&
      enabled &&
      nextDraft.visualTemplate === "" &&
      value.page.visualTemplate !== ""
    ) {
      const display = widgetDisplayForSelection(visualTemplates, value.page.visualTemplate);
      if (display !== null) {
        nextDraft.visualTemplate = value.page.visualTemplate;
        nextDraft.params = mergeParamsForSelection(
          visualTemplates,
          value.widget.visualTemplate,
          value.page.visualTemplate,
          value.widget.params,
        );
      }
    }
    onChange(nextValue);
    if (enabled) onActiveChange(channel);
    else if (active === channel) {
      const other = channel === "page" ? "widget" : "page";
      if (value[other].enabled) onActiveChange(other);
    }
  };

  const templateParamsFields = (
    <TemplateParamsFields
      schema={paramsSchema}
      values={draft.params}
      collections={selectedEditor?.version === 2 ? selectedEditor.collections : undefined}
      references={selectedEditor?.version === 2 ? selectedEditor.references : undefined}
      groups={selectedEditor?.version === 2 ? selectedEditor.groups : undefined}
      fields={selectedEditor?.version === 2 ? selectedEditor.fields : undefined}
      valueLabels={selectedEditor?.version === 2 ? selectedEditor.valueLabels : undefined}
      onChange={(params) => setDraft({ params })}
    />
  );
  const labelFor = (channel: ChatLinkSurface) =>
    compact && channel === "page" && value.page.identificationMode === "internal"
      ? "Page interne"
      : LABELS[channel];

  return (
    <fieldset className="field">
      <legend>{compact ? "Accès et affichage" : "Canaux de diffusion"}</legend>
      <p className="hint" style={{ marginTop: 0 }}>
        Activez les canaux à diffuser. Chaque canal garde sa propre configuration.
      </p>

      <div className="channel-toggles">
        {visibleChannels.map((channel) => (
          <label key={channel} className="check channel-toggle">
            <input
              type="checkbox"
              checked={value[channel].enabled}
              disabled={channel === "widget" && value.page.identificationMode === "internal"}
              onChange={(event) => toggle(channel, event.target.checked)}
            />
            <span>
              <strong>{labelFor(channel)}</strong>
              <small>
                {channel === "page"
                  ? value.page.identificationMode === "internal"
                    ? "Accès backoffice /assistants/<id>"
                    : "URL publique /l/<jeton>"
                  : "Snippet à intégrer sur un site tiers"}
              </small>
            </span>
          </label>
        ))}
      </div>

      <div className="channel-tabs" role="tablist" aria-label="Configuration du canal">
        {visibleChannels.map((channel) => (
          <button
            key={channel}
            type="button"
            role="tab"
            aria-selected={active === channel}
            className={`channel-tab${active === channel ? " active" : ""}`}
            disabled={!value[channel].enabled}
            onClick={() => onActiveChange(channel)}
          >
            {labelFor(channel)}
            {value[channel].enabled ? null : " (désactivé)"}
          </button>
        ))}
      </div>

      {draft.enabled ? (
        <div className="channel-config">
          {type === "specifique" ? (
            <p className="hint">
              Identification : utilisateur lié à l’assistant IA. Aucun formulaire de contact.
            </p>
          ) : active === "widget" ? (
            <p className="hint">
              Identification : anonyme. Aucun formulaire de contact dans le widget.
            </p>
          ) : (
            <label className="field">
              Identification
              <UiSelect
                value={draft.identificationMode}
                onChange={(event) => {
                  const mode = event.target.value as ActiveLinkIdentificationMode;
                  if (mode === "internal") {
                    onChange({
                      ...value,
                      page: { ...value.page, enabled: true, identificationMode: "internal" },
                      widget: { ...value.widget, enabled: false },
                    });
                    onActiveChange("page");
                    return;
                  }
                  setDraft({ identificationMode: mode });
                }}
              >
                {allowedIdentificationModes.includes("contact") ? (
                  <option value="contact">Nom et contact</option>
                ) : null}
                {allowedIdentificationModes.includes("anonymous") ? (
                  <option value="anonymous">Anonyme</option>
                ) : null}
                {allowedIdentificationModes.includes("otp") ? (
                  <option value="otp">Code par email (OTP)</option>
                ) : null}
                {allowedIdentificationModes.includes("internal") ? (
                  <option value="internal">Interne ONIR-CMS</option>
                ) : null}
                {allowedIdentificationModes.includes("registered") ? (
                  <option value="registered">Utilisateur inscrit</option>
                ) : null}
              </UiSelect>
            </label>
          )}

          {type === "standard" &&
          active === "page" &&
          draft.identificationMode === "registered" &&
          onRegistrationSettingsChange !== undefined ? (
            <div className="registration-settings" style={{ marginBottom: "0.85rem" }}>
              <p className="hint" style={{ marginTop: 0 }}>
                Les utilisateurs s’inscrivent avec email + mot de passe et doivent être actifs sur
                cette application. Ce mode est distinct des utilisateurs internes ONIR-CMS.
              </p>
              {onProfileModelChange === undefined ? null : (
                <AppProfileModelField value={profileModelId} onChange={onProfileModelChange} />
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={registrationRequiresApproval}
                  onChange={(event) =>
                    onRegistrationSettingsChange({
                      registrationRequiresApproval: event.target.checked,
                      registrationTwoFactorRequired,
                    })
                  }
                />
                <span>Validation par un administrateur requise</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={registrationTwoFactorRequired}
                  onChange={(event) =>
                    onRegistrationSettingsChange({
                      registrationRequiresApproval,
                      registrationTwoFactorRequired: event.target.checked,
                    })
                  }
                />
                <span>
                  2FA obligatoire par email
                  <small style={{ display: "block", opacity: 0.8 }}>
                    Les connexions protégées sont refusées si le service email est indisponible.
                  </small>
                </span>
              </label>
            </div>
          ) : null}

          {active === "widget" ? (
            <p className="hint">
              Confidentialité : aucune politique affichée. L’intégrateur du widget assume la
              responsabilité de l’intégration.
            </p>
          ) : (
            <label className="field">
              Confidentialité
              <UiSelect
                value={draft.confidentialiteId}
                onChange={(event) => setDraft({ confidentialiteId: event.target.value })}
              >
                <option value="">— Aucune —</option>
                {confidentialites.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.titre}
                  </option>
                ))}
              </UiSelect>
            </label>
          )}

          <label className="field">
            {compact ? "Modèle visuel" : "Template visuel"}
            <UiSelect
              value={draft.visualTemplate}
              disabled={!compact && selectableTemplates.length === 0}
              onChange={(event) => {
                const next = event.target.value;
                const display = widgetDisplayForSelection(visualTemplates, next);
                const nextDraft: ChannelDraft = {
                  ...draft,
                  visualTemplate: next,
                  params: mergeParamsForSelection(
                    visualTemplates,
                    draft.visualTemplate,
                    next,
                    draft.params,
                  ),
                  ...(display === null ? {} : { widgetPosition: display.defaultPosition }),
                };
                const nextValue = { ...value, [active]: nextDraft };
                if (
                  active === "page" &&
                  value.widget.enabled &&
                  value.widget.visualTemplate === "" &&
                  display !== null
                ) {
                  nextValue.widget = {
                    ...value.widget,
                    visualTemplate: next,
                    params: mergeParamsForSelection(
                      visualTemplates,
                      value.widget.visualTemplate,
                      next,
                      value.widget.params,
                    ),
                    widgetPosition: display.defaultPosition,
                  };
                }
                onChange(nextValue);
              }}
            >
              <option value="">{compact ? "Affichage par défaut" : "— Défaut —"}</option>
              {selectedNotSelectable ? (
                <option value={draft.visualTemplate} disabled>
                  {selectedOutsideUsecase
                    ? "Modèle sélectionné (hors usage)"
                    : "Modèle sélectionné indisponible"}
                </option>
              ) : null}
              {selectableTemplates.flatMap((item) =>
                item.versions
                  .filter((entry) => active !== "widget" || entry.widget !== null)
                  .map((entry) => {
                    const selection = `${item.id}@${entry.version}`;
                    const unavailable = entry.disabled || entry.healthStatus === "error";
                    return (
                      <option
                        key={selection}
                        value={selection}
                        disabled={unavailable && draft.visualTemplate !== selection}
                      >
                        {item.name} ({entry.version})
                        {entry.disabled
                          ? " · désactivée"
                          : entry.healthStatus === "error"
                            ? " · en erreur"
                            : ""}
                      </option>
                    );
                  }),
              )}
            </UiSelect>
            <span className="hint">
              {active === "widget" && selectableTemplates.length === 0
                ? "Aucun template installé ne supporte le widget."
                : compact
                  ? "Les paramètres compatibles sont conservés lors du changement de modèle."
                  : "Changer de template réinitialise ses paramètres aux valeurs par défaut."}
            </span>
          </label>

          {active === "widget" && widgetDisplay !== null ? (
            <label className="field">
              Position du widget
              <UiSelect
                value={draft.widgetPosition}
                onChange={(event) =>
                  setDraft({ widgetPosition: event.target.value as WidgetPosition })
                }
              >
                {WIDGET_POSITIONS.filter((position) =>
                  widgetDisplay.allowedPositions.includes(position),
                ).map((position) => (
                  <option key={position} value={position}>
                    {position === "bottom-right"
                      ? "En bas à droite"
                      : position === "bottom-left"
                        ? "En bas à gauche"
                        : position === "top-right"
                          ? "En haut à droite"
                          : "En haut à gauche"}
                  </option>
                ))}
              </UiSelect>
            </label>
          ) : null}

          {compact ? (
            <p className="hint">
              Personnalisez les paramètres du modèle après la création, dans les paramètres
              d’affichage.
            </p>
          ) : (
            templateParamsFields
          )}
        </div>
      ) : (
        <p className="hint">Active ce canal pour configurer sa diffusion.</p>
      )}

      {active === "widget" ? (
        <p className="hint">
          Template compatible requis, position bornée par le template. Le snippet ne contient que le
          jeton et la position.
        </p>
      ) : null}
    </fieldset>
  );
}

/** Convertit un template visuel sélectionné en champs API. */
export function channelApiPayload(draft: ChannelDraft): {
  enabled: boolean;
  identificationMode: ActiveLinkIdentificationMode;
  confidentialiteId: string | null;
  visualTemplateId: string | null;
  visualTemplateVersion: string | null;
  visualTemplateParams: TemplateParamValues;
  widgetConfig: { position: WidgetPosition };
} {
  const template = parseVisualTemplateSelection(draft.visualTemplate);
  return {
    enabled: draft.enabled,
    identificationMode: draft.identificationMode,
    confidentialiteId: draft.confidentialiteId === "" ? null : draft.confidentialiteId,
    visualTemplateId: template.id,
    visualTemplateVersion: template.version,
    visualTemplateParams: draft.params,
    widgetConfig: { position: draft.widgetPosition },
  };
}
