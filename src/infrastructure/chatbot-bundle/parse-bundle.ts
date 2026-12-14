import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { publicDiagnosticPath } from "@/application/use-cases/chatbot-bundle/preview-diagnostic-path";
import {
  type BundleValidation,
  parseChatbotBundle,
} from "@/application/use-cases/chatbot-bundle/validate-bundle";
import schema from "@/domain/chatbot-bundle/schema-v1.json";

// Only the local, versioned contract is compiled. No caller-supplied schema,
// remote refs, defaults, coercion or removal of properties.
const ajv = new Ajv2020({
  strict: true,
  // The existing contract uses conditional subschemas and type-less guards.
  strictTypes: false,
  strictRequired: false,
  allErrors: false,
  ownProperties: true,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  validateFormats: true,
});
addFormats(ajv, { mode: "full", formats: ["date-time"] });
let compiled: ReturnType<typeof ajv.compile> | undefined;

/** Trusted server-side composition boundary for B02/B03, not an HTTP route. */
export function parseBundle(text: string): BundleValidation {
  return parseChatbotBundle(
    text,
    (document, contract) => {
      if (contract !== schema) return false;
      compiled ??= ajv.compile(schema);
      return compiled(document) === true;
    },
    () => publicDiagnosticPath(compiled?.errors?.[0]?.instancePath ?? ""),
  );
}
