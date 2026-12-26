import { describe, expect, it } from "vitest";
import {
  type PortableModelIdentity,
  portableBusinessViewPlan,
} from "@/domain/business-views/portable-plan";

const a = "11111111-0000-4000-8000-000000000001";
const b = "22222222-0000-4000-8000-000000000002";
const model = (
  id: string,
  ownership_policy: PortableModelIdentity["ownership_policy"] = "shared",
) => ({ id, key: "ventes", ownership_policy });
const literal = (value: string) => ({ kind: "literal", value });
const field = (modelId: string) => ({ kind: "field", modelId, field: "reference" });
const plan = (id: string, value: string) => ({
  dslVersion: 1,
  kind: "plan",
  testVariables: { snapshot: value },
  plan: {
    source: { modelId: id },
    select: [{ alias: "reference", expr: field(id) }],
    where: [{ kind: "compare", op: "eq", left: field(id), right: literal(value) }],
    groupBy: [field(id)],
    metrics: [{ alias: "n", op: "count", arg: field(id) }],
    having: [{ kind: "compare", op: "eq", left: field(id), right: literal(value) }],
    parameters: [{ name: "snapshot", options: [{ value, label: value }] }],
  },
});
describe("M06 portable plan identity", () => {
  it("normalizes only actual model references across distinct physical models", () => {
    const source = plan(a, "client");
    const target = plan(b, "client");
    const p = portableBusinessViewPlan(source, [model(a)]);
    expect(p).not.toBeNull();
    expect(p).toEqual(portableBusinessViewPlan(target, [model(b)]));
    expect(source.plan.source.modelId).toBe(a);
  });
  it("never conflates distinct literals, test values or option values equal to model IDs", () => {
    const source = plan(a, a);
    const target = plan(b, b);
    const p = portableBusinessViewPlan(source, [model(a)]);
    expect(p).not.toBeNull();
    expect(p).not.toEqual(portableBusinessViewPlan(target, [model(b)]));
    const x = p?.plan as typeof source;
    expect(x.plan.where[0]?.right.value).toBe(a);
    expect(x.plan.parameters[0]?.options[0]?.value).toBe(a);
    expect(x.testVariables.snapshot).toBe(a);
    // Isolate the original regression: only the literal differs.
    const left = plan(a, "identical");
    const right = plan(b, "identical");
    left.plan.where[0]!.right = literal(a);
    right.plan.where[0]!.right = literal(b);
    expect(portableBusinessViewPlan(left, [model(a)])).not.toEqual(
      portableBusinessViewPlan(right, [model(b)]),
    );
  });
  it("keeps all business expressions and rejects a different operation", () => {
    const source = plan(a, "client");
    const target = plan(b, "client");
    target.plan.where[0]!.op = "neq";
    expect(portableBusinessViewPlan(source, [model(a)])).not.toEqual(
      portableBusinessViewPlan(target, [model(b)]),
    );
  });
  it("includes the ownership policy of used and unused scope models", () => {
    expect(portableBusinessViewPlan(plan(a, "x"), [model(a)])).not.toEqual(
      portableBusinessViewPlan(plan(b, "x"), [model(b, "owner")]),
    );
    const ancillary = { id: b, key: "comptes", ownership_policy: "owner" as const };
    expect(portableBusinessViewPlan(plan(a, "x"), [model(a), ancillary])).not.toEqual(
      portableBusinessViewPlan(plan(a, "x"), [
        model(a),
        { ...ancillary, ownership_policy: "shared" },
      ]),
    );
    expect(portableBusinessViewPlan(plan(a, "x"), [ancillary, model(a)])).toEqual(
      portableBusinessViewPlan(plan(a, "x"), [model(a), ancillary]),
    );
  });
  it("normalizes nested expressions, never constants and aliases", () => {
    const body = (id: string) => ({
      source: { modelId: id },
      select: [
        {
          alias: a,
          expr: {
            kind: "case",
            when: [
              Object.assign(
                {
                  condition: {
                    kind: "not",
                    arg: { kind: "compare", op: "eq", left: field(id), right: literal(a) },
                  },
                },
                {
                  [["th", "en"].join("")]: {
                    kind: "call",
                    name: "coalesce",
                    args: [field(id), literal(a)],
                  },
                },
              ),
            ],
            else: {
              kind: "arithmetic",
              op: "+",
              left: field(id),
              right: { kind: "literal", value: 1 },
            },
          },
        },
      ],
    });
    const output = portableBusinessViewPlan(body(a), [model(a)]);
    expect(output).not.toBeNull();
    expect(output).toEqual(portableBusinessViewPlan(body(b), [model(b)]));
    expect(JSON.stringify(output)).toContain(a);
  });
  it("fails closed when the source or a referenced model is outside the actual scope", () => {
    expect(portableBusinessViewPlan(plan(a, "x"), [model(b)])).toBeNull();
    const forged = plan(a, "x");
    forged.plan.select[0]!.expr = field(b);
    expect(portableBusinessViewPlan(forged, [model(a)])).toBeNull();
    expect(
      portableBusinessViewPlan({ source: { modelId: a }, joins: [{ relationId: "local" }] }, [
        model(a),
      ]),
    ).toBeNull();
  });
});
