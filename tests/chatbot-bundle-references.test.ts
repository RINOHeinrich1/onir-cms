import { describe, expect, it } from "vitest";
import {
  BUNDLE_LIMITS,
  parseChatbotBundle,
} from "@/application/use-cases/chatbot-bundle/validate-bundle";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

// B01.B1 isolates semantics from the structural adapter. Mutations below preserve
// the B01.A structure. B01.B2 must run these with the real Draft 2020-12 adapter.
const parse = (bundle: unknown) => parseChatbotBundle(JSON.stringify(bundle), () => true);
const mutate = (change: (bundle: typeof example) => void) => {
  const bundle = structuredClone(example);
  change(bundle);
  return parse(bundle);
};
function issue(result: ReturnType<typeof parse>, code: string) {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.issues.map((entry) => entry.code)).toContain(code);
}
function first<T>(values: readonly T[]): T {
  const value = values[0];
  if (value === undefined) throw new Error("fixture item missing");
  return value;
}

describe("Chatbot Bundle B01.B1 — pure semantic core", () => {
  it("accepts hotel and does not replace original references", () => {
    expect(parse(example)).toEqual({ ok: true, bundle: example });
  });
  it("rejects malformed JSON before schema validation", () => {
    issue(
      parseChatbotBundle("{", () => {
        throw new Error("not called");
      }),
      "invalid_json",
    );
  });
  it("fails closed when the trusted schema adapter refuses", () => {
    issue(
      parseChatbotBundle(JSON.stringify(example), () => false),
      "schema_invalid",
    );
  });
  it("bounds size and depth before schema validation", () => {
    issue(
      parseChatbotBundle(" ".repeat(BUNDLE_LIMITS.bytes + 1), () => true),
      "bundle_too_large",
    );
    issue(
      parseChatbotBundle(`${"[".repeat(40)}0${"]".repeat(40)}`, () => true),
      "bundle_complexity",
    );
  });
  it("rejects prototype keys even inside free JSON", () => {
    issue(
      parseChatbotBundle('{"__proto__":{}}', () => true),
      "unsafe_key",
    );
  });
  it("rejects nonfinite JSON numbers", () => {
    issue(
      parseChatbotBundle("1e400", () => true),
      "invalid_number",
    );
  });
  it("rejects duplicate local model refs", () => {
    issue(
      mutate((b) => {
        b.dependencies.models.push(structuredClone(first(b.dependencies.models)));
      }),
      "duplicate_ref",
    );
  });
  it("rejects unknown template refs", () => {
    issue(
      mutate((b) => {
        b.chatbot.channels.page.templateRef = "absent";
      }),
      "missing_ref",
    );
  });
  it("rejects versions attached to another model", () => {
    issue(
      mutate((b) => {
        first(b.dependencies.modelVersions).modelRef = "chambre-demo";
      }),
      "version_model_mismatch",
    );
  });
  it("rejects cycle in reusable models", () => {
    issue(
      mutate((b) => {
        b.dependencies.models[0]?.definition.fields.push(
          Object.assign(
            { name: "child", label: "Child", type: "fiche", required: false },
            { ficheKey: "chambre-demo" },
          ),
        );
      }),
      "model_cycle",
    );
  });
  it("rejects foreign model selection", () => {
    issue(
      mutate((b) => {
        first(b.records ?? []).modelRef = "reservation-demo";
      }),
      "record_model_mismatch",
    );
  });
  it("rejects missing selected record", () => {
    issue(
      mutate((b) => {
        b.chatbot.config.informationSources.dataSources.models["chambre-demo"].recordRefs = [
          "absent",
        ];
      }),
      "missing_record_ref",
    );
  });
  it("preserves explicit empty selection", () => {
    const result = mutate((b) => {
      b.chatbot.config.informationSources.dataSources.models["chambre-demo"].recordRefs = [];
    });
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.bundle).toMatchObject({
        chatbot: {
          config: {
            informationSources: {
              dataSources: { models: { "chambre-demo": { mode: "selected", recordRefs: [] } } },
            },
          },
        },
      });
  });
  it("rejects unknown fieldUsage path", () => {
    issue(
      mutate((b) => {
        Object.assign(
          b.chatbot.config.informationSources.dataSources.models["chambre-demo"].fieldUsage,
          { missing: "context" },
        );
      }),
      "unknown_field_usage",
    );
  });
  it("rejects a record supplied twice as data and opaque reference", () => {
    issue(
      mutate((b) => {
        Object.assign(b.dependencies, {
          recordReferences: [{ ref: "chambre-standard", modelRef: "chambre-demo" }],
        });
      }),
      "duplicate_record_ref",
    );
  });
  it("checks binding channel and template", () => {
    issue(
      mutate((b) => {
        Object.assign(b, {
          bindings: [
            {
              surface: "widget",
              templateRef: "starter-ui",
              contractKey: "gallery",
              mode: "disabled",
            },
          ],
        });
      }),
      "binding_channel_mismatch",
    );
  });
  it("checks binding model version ownership", () => {
    issue(
      mutate((b) => {
        Object.assign(b, {
          bindings: [
            {
              surface: "page",
              templateRef: "starter-ui",
              contractKey: "gallery",
              mode: "fiche_model",
              modelRef: "chambre-demo",
              modelVersionRef: "reservation-demo-v1",
              mapping: { collection: "items", item: { label: { kind: "field", field: "nom" } } },
            },
          ],
        });
      }),
      "version_model_mismatch",
    );
  });
  it("rejects unresolved webhook secret slot", () => {
    issue(
      mutate((b) => {
        first(b.webhooks ?? []).auth.tokenRef = "absent";
      }),
      "missing_ref",
    );
  });
  it("checks trigger field existence against collection snapshot", () => {
    issue(
      mutate((b) => {
        const hook = first(b.webhooks ?? []);
        Object.assign(first(hook.triggers), {
          eventType: "fiche.draft.field_filled",
          fieldKey: "missing",
        });
      }),
      "webhook_trigger_field_missing",
    );
  });
  it("rejects required mappings not guaranteed by a trigger", () => {
    issue(
      mutate((b) => {
        const hook = first(b.webhooks ?? []);
        Object.assign(first(hook.triggers), {
          eventType: "fiche.draft.field_filled",
          fieldKey: "nom",
        });
      }),
      "webhook_mapping_not_guaranteed",
    );
  });
  it("rejects prototype segment of nested webhook mapping target", () => {
    issue(
      mutate((b) => {
        first(first(b.webhooks ?? []).fieldMappings).target = "customer.__proto__.name";
      }),
      "unsafe_mapping_target",
    );
  });
});
