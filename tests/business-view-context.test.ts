import { expect, it } from "vitest";
import { declaredInputs, serverSources } from "@/domain/business-views/runtime-context";

it("construit le contexte serveur en UTC et limite les entrées du formulaire", () => {
  const context = serverSources(
    [
      { name: "today", type: "date", allowedSources: ["system"] },
      { name: "linkId", type: "string", allowedSources: ["actor"] },
    ],
    { organizationId: "org", linkId: "lien" },
    new Date("2026-03-01T00:00:00Z"),
  );
  expect(context.system).toEqual({ today: "2026-03-01" });
  expect(context.actor).toEqual({ linkId: "lien" });
  const inputs = [{ key: "prix", type: "integer" as const, required: false }];
  expect(declaredInputs(inputs, { prix: 0 })).toEqual({ prix: 0 });
  expect(declaredInputs(inputs, { prix: 1.5 })).toBeNull();
  expect(declaredInputs(inputs, { linkId: "autre" })).toBeNull();
});
