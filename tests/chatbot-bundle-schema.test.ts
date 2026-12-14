import { describe, expect, it } from "vitest";
import schema from "@/domain/chatbot-bundle/schema-v1.json";
import { AI_PROVIDER_PRESETS } from "@/domain/entities/ai-provider";
import { ACTIVE_LINK_IDENTIFICATION_MODES } from "@/domain/entities/chat";
import { FICHE_REFERENCE_FIELD_TYPES, TEMPLATE_FIELD_TYPES } from "@/domain/entities/chat-template";
import { FIELD_USAGES } from "@/domain/entities/chatbot-information";
import {
  WEBHOOK_AUTH_TYPES,
  WEBHOOK_BODY_MODES,
  WEBHOOK_FIELD_SOURCES,
  WEBHOOK_FILE_MODES,
  WEBHOOK_HTTP_METHODS,
} from "@/domain/entities/webhook";
import { FICHE_WEBHOOK_EVENT_TYPES } from "@/domain/entities/webhook-event";
import { FICHE_RETRIEVAL_MODES } from "@/domain/fiche-retrieval";
import { TEMPLATE_FICHE_CONDITION_OPERATORS } from "@/domain/template-fiche-conditions";
import { WIDGET_POSITIONS } from "@/domain/widget";

function sameValues(actual: readonly unknown[], expected: readonly unknown[]) {
  expect([...actual].sort()).toEqual([...expected].sort());
}

describe("Chatbot Bundle V1 — parité structurelle avec le domaine", () => {
  const d = schema.$defs;

  it("reprend les types de champs, les stratégies et fieldUsage", () => {
    sameValues(d.field.properties.type.enum, [
      ...TEMPLATE_FIELD_TYPES,
      ...FICHE_REFERENCE_FIELD_TYPES,
    ]);
    sameValues(d.retrieval.properties.mode.enum, FICHE_RETRIEVAL_MODES);
    sameValues(d.source.properties.fieldUsage.additionalProperties.enum, FIELD_USAGES);
    sameValues(d.condition.properties.operator.enum, TEMPLATE_FICHE_CONDITION_OPERATORS);
  });

  it("reprend les canaux, positions et fournisseurs", () => {
    sameValues(d.channel.properties.identificationMode.enum, ACTIVE_LINK_IDENTIFICATION_MODES);
    sameValues(d.channel.properties.widgetConfig.properties.position.enum, WIDGET_POSITIONS);
    const preferred = d.ai.oneOf.find((entry) => entry.properties.mode.const === "preferred");
    expect(preferred).toBeDefined();
    sameValues(preferred?.properties.preset?.enum ?? [], AI_PROVIDER_PRESETS);
  });

  it("couvre les événements et authentifications natifs sans secrets littéraux", () => {
    sameValues(d.webhook.properties.httpMethod.enum, WEBHOOK_HTTP_METHODS);
    sameValues(d.webhook.properties.bodyMode.enum, WEBHOOK_BODY_MODES);
    sameValues(d.fieldMapping.properties.source.enum, WEBHOOK_FIELD_SOURCES);
    sameValues(d.fieldMapping.properties.fileMode.enum, WEBHOOK_FILE_MODES);
    sameValues(
      d.auth.oneOf.map((entry) => entry.properties.type.const),
      WEBHOOK_AUTH_TYPES,
    );
    sameValues(
      d.trigger.oneOf.flatMap((entry) => {
        const event = entry.properties.eventType;
        return "enum" in event && event.enum !== undefined ? event.enum : [event.const];
      }),
      FICHE_WEBHOOK_EVENT_TYPES,
    );
    for (const entry of d.auth.oneOf) {
      for (const key of ["token", "password", "secret", "key", "clientSecret"]) {
        expect(Object.hasOwn(entry.properties, key)).toBe(false);
      }
    }
  });
});
