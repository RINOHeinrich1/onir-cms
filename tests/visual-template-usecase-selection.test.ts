import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChannelDrafts } from "@/components/links/LinkChannelsFields";
import { LinkChannelsFields } from "@/components/links/LinkChannelsFields";
import type { VisualTemplateOption } from "@/components/links/types";
import {
  defaultStarterSelection,
  filterTemplatesForUsecase,
  selectedTemplateVersion,
  templateVersionSupportsAi,
  usecaseForOrientation,
} from "@/components/links/visual-template-selection";

function option(
  id: string,
  versions: {
    version: string;
    supportedUsecase: VisualTemplateOption["versions"][number]["supportedUsecase"];
    disabled?: boolean;
    healthStatus?: "unknown" | "ok" | "error";
  }[],
): VisualTemplateOption {
  return {
    id,
    key: id,
    name: id,
    versions: versions.map((entry) => ({
      version: entry.version,
      params: [],
      supportedUsecase: [...entry.supportedUsecase],
      capabilities: ["messages"],
      identificationModes: ["contact", "anonymous"],
      shadowDom: "open",
      widget: null,
      disabled: entry.disabled ?? false,
      healthStatus: entry.healthStatus ?? "ok",
    })),
  };
}

function drafts(visualTemplate = ""): ChannelDrafts {
  return {
    page: {
      enabled: true,
      identificationMode: "anonymous",
      confidentialiteId: "",
      visualTemplate,
      params: {},
      widgetPosition: "bottom-right",
    },
    widget: {
      enabled: false,
      identificationMode: "anonymous",
      confidentialiteId: "",
      visualTemplate: "",
      params: {},
      widgetPosition: "bottom-right",
    },
  };
}

function markup(templates: VisualTemplateOption[], usecaseFilter: "website" | null, selected = "") {
  return renderToStaticMarkup(
    createElement(LinkChannelsFields, {
      value: drafts(selected),
      onChange: () => undefined,
      active: "page",
      onActiveChange: () => undefined,
      type: "standard",
      visualTemplates: templates,
      usecaseFilter,
      confidentialites: [],
      compact: true,
    }),
  );
}

describe("sélection manuelle par supportedUsecase", () => {
  it("map les orientations vers les usages fermés", () => {
    expect(usecaseForOrientation("website")).toBe("website");
    expect(usecaseForOrientation("assistant")).toBe("ai_assistant");
    expect(usecaseForOrientation("business-monitoring")).toBe("observability");
    expect(usecaseForOrientation(null)).toBeNull();
  });

  it("filtre les versions par usage sans muter l'entrée", () => {
    const mixed = option("mixed", [
      { version: "1.0.0", supportedUsecase: ["website"] },
      { version: "2.0.0", supportedUsecase: ["ai_assistant"] },
    ]);
    const assistant = option("assistant", [
      { version: "1.0.0", supportedUsecase: ["ai_assistant"] },
    ]);
    const websiteOnly = filterTemplatesForUsecase([mixed, assistant], "website");
    expect(websiteOnly).toHaveLength(1);
    expect(websiteOnly[0]?.versions.map((entry) => entry.version)).toEqual(["1.0.0"]);
    expect(mixed.versions).toHaveLength(2);
    expect(filterTemplatesForUsecase([mixed, assistant], null)).toEqual([mixed, assistant]);
  });

  it("ne propose pas un template legacy (défaut ai_assistant) pour un site", () => {
    const starter = option("starter", [{ version: "1.0.0", supportedUsecase: ["ai_assistant"] }]);
    expect(filterTemplatesForUsecase([starter], "website")).toEqual([]);
    expect(filterTemplatesForUsecase([starter], "ai_assistant")).toHaveLength(1);
    expect(defaultStarterSelection([starter], "website")).toBeNull();
    expect(defaultStarterSelection([starter], "ai_assistant")).toMatchObject({
      visualTemplate: "starter@1.0.0",
    });
  });

  it("ne présélectionne pas starter si sa version website est désactivée ou en erreur", () => {
    const disabled = option("starter", [
      { version: "1.0.0", supportedUsecase: ["website"], disabled: true },
    ]);
    const error = option("starter", [
      { version: "1.0.0", supportedUsecase: ["website"], healthStatus: "error" },
    ]);
    expect(defaultStarterSelection([disabled], "website")).toBeNull();
    expect(defaultStarterSelection([error], "website")).toBeNull();
  });

  it("n'active l'IA que pour un template hybride déclarant ai_assistant et messages", () => {
    const siteOnly = option("site", [{ version: "1.0.0", supportedUsecase: ["website"] }]);
    const hybrid = option("hybrid", [
      { version: "1.0.0", supportedUsecase: ["website", "ai_assistant"] },
    ]);
    const version = selectedTemplateVersion([siteOnly, hybrid], "site@1.0.0");
    expect(templateVersionSupportsAi(version)).toBe(false);
    expect(
      templateVersionSupportsAi(selectedTemplateVersion([siteOnly, hybrid], "hybrid@1.0.0")),
    ).toBe(true);
    expect(templateVersionSupportsAi(null)).toBe(false);
  });

  it("rend uniquement les templates website et l'affichage par défaut", () => {
    const templates = [
      option("tpl-site", [{ version: "1.0.0", supportedUsecase: ["website"] }]),
      option("tpl-assistant", [{ version: "1.0.0", supportedUsecase: ["ai_assistant"] }]),
    ];
    const html = markup(templates, "website");
    expect(html).toContain('value="tpl-site@1.0.0"');
    expect(html).not.toContain('value="tpl-assistant@1.0.0"');
    expect(html).toContain('value=""');
    expect(html).toContain("Affichage par défaut");
  });

  it("conserve un template de brouillon non compatible sans le proposer", () => {
    const templates = [
      option("tpl-site", [{ version: "1.0.0", supportedUsecase: ["website"] }]),
      option("tpl-assistant", [{ version: "1.0.0", supportedUsecase: ["ai_assistant"] }]),
    ];
    const html = markup(templates, "website", "tpl-assistant@1.0.0");
    expect(html).toContain('value="tpl-site@1.0.0"');
    expect(html).toContain('value="tpl-assistant@1.0.0"');
    expect(html).toContain("Modèle sélectionné (hors usage)");
    expect(html).toMatch(/value="tpl-assistant@1\.0\.0"[^>]*disabled/);
  });

  it("sans filtre (édition), tous les templates restent proposés", () => {
    const templates = [
      option("tpl-site", [{ version: "1.0.0", supportedUsecase: ["website"] }]),
      option("tpl-assistant", [{ version: "1.0.0", supportedUsecase: ["ai_assistant"] }]),
    ];
    const html = markup(templates, null);
    expect(html).toContain('value="tpl-site@1.0.0"');
    expect(html).toContain('value="tpl-assistant@1.0.0"');
  });
});
