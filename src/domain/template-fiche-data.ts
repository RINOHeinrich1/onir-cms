import type { TemplateDataBinding } from "@/domain/template-data";
import type { TemplateFicheCondition } from "@/domain/template-fiche-conditions";
export type TemplateFicheSurface = "page" | "widget";
export type TemplateFicheBindingScope = {
  organizationId: string;
  templateVersionId: string;
  contractKey: string;
} & (
  | {
      linkId: null;
      surface: null;
    }
  | {
      linkId: string;
      surface: TemplateFicheSurface;
    }
);
/** Ligne publiée uniquement. Les formulaires non sauvegardés restent hors du runtime. */
export type TemplateFicheBinding = TemplateFicheBindingScope & {
  id: string;
  revision: number;
} & (
    | {
        mode: "disabled";
      }
    | {
        mode: "fiche_model";
        modelId: string;
        modelVersion: number;
        mapping: unknown;
        conditions?: TemplateFicheCondition[];
        maxRows: number;
      }
  );
export type ResolvedTemplateDataBinding =
  | {
      provider: "fiche_model";
      binding: Extract<
        TemplateFicheBinding,
        {
          mode: "fiche_model";
        }
      >;
    }
  | {
      provider: "sql";
      binding: TemplateDataBinding;
    }
  | {
      provider: "disabled";
    }
  | {
      provider: "unbound";
    };
