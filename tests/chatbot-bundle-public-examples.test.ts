import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/chatbot-bundles/schema/route";
import schema from "@/domain/chatbot-bundle/schema-v1.json";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";

describe("B05 — contrat et exemples publics", () => {
  it("serves the exact V1 schema", async () => {
    const response = GET();
    expect(await response.json()).toEqual(schema);
  });
  for (const name of ["chatbot-bundle-inform-v1.json", "chatbot-bundle-hotel-v1.json"]) {
    it(`validates ${name} with real Ajv and maintains public parity`, () => {
      const source = readFileSync(`docs/examples/${name}`, "utf8");
      expect(readFileSync(`public/chatbot-bundles/${name}`, "utf8")).toBe(source);
      const result = parseBundle(source);
      expect(result.ok, JSON.stringify(result.ok ? [] : result.issues)).toBe(true);
    });
  }
});
