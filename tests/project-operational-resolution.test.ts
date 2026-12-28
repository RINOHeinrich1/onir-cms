import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import type { ProjectAiObservation } from "@/application/ports/project-operational-preview-reader";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import { resolveProjectFunctional } from "@/application/use-cases/project-bundle/resolve-functional";
import { resolveProjectOperational } from "@/application/use-cases/project-bundle/resolve-operational";
import {
  writeBundleTemplateZip,
  writeChatbotZip,
} from "@/infrastructure/archive/chatbot-bundle-zip";
import { parseProjectBundle } from "@/infrastructure/project-bundle/parse-project-bundle";
import { readProjectArchive } from "@/infrastructure/project-bundle/project-archive";
import { functionalChoices } from "./helpers/project-functional";
import {
  archiveOf,
  b3Fixture,
  packageFixture,
  png,
  sha,
  withPackage,
} from "./helpers/project-operational-resolution";

const actor: Actor = { id: "admin-a", organizationId: "org-a", role: "admin", isSuperAdmin: false };
const pack = packageFixture("catalog-test");
const defaultAi: ProjectAiObservation = {
  exact: "one",
  response: { source: "unconfigured", state: "mapping_required" },
  assistant: { source: "unconfigured", state: "mapping_required" },
  fingerprint: "PRIVATE_ROUTE_B3",
  directTarget: { providerId: "PRIVATE_PROVIDER_B3", model: "deepseek-flash" },
};
function setup() {
  let evidence: typeof pack.evidence | null = pack.evidence;
  let ai = defaultAi;
  let storage = { max: "10000", used: "3" };
  let snapshots = 0;
  let assigned = true;
  let visible = true;
  const reader = vi.fn(async () => evidence);
  const deps: ProjectPreviewDependencies = {
    parse: parseProjectBundle,
    ownershipEnabled: true,
    chatViewsEnabled: true,
    snapshot: async (_org, read) => {
      snapshots++;
      return read({
        catalogue: {
          listVisibleVersions: async () => (visible ? [{ ...pack.row, assigned }] : []),
          listKnownRevisions: async () => [],
        },
        models: { findByKey: async () => null, listVersions: async () => [] },
        access: {
          privacy: { findByTitre: async () => null },
          isProfileModelAssigned: async () => false,
        },
        bindings: { listDefaults: async () => [] },
        operational: {
          capacity: async () => ({ maxChatbots: 10, chatbotsCount: 0 }),
          checkStorageMinimum: async () => {},
          observeAi: async () => ai,
          storageUsage: async () => storage,
        },
        packageEvidence: reader,
      });
    },
  };
  const run = async (body: unknown, bytes?: ReadonlyMap<string, Buffer>, who = actor) =>
    resolveProjectOperational(deps, who, JSON.stringify(body), bytes);
  const select = async (bundle = b3Fixture(), bytes?: ReadonlyMap<string, Buffer>) => {
    const first = await run({ bundle, choices: [] }, bytes);
    if (!first.ok) throw Error(JSON.stringify(first));
    const body = {
      bundle,
      choices: functionalChoices(first.draft),
      basisHash: first.draft.basisHash,
    };
    const r = await run(body, bytes);
    if (!r.ok) throw Error(JSON.stringify(r));
    return { body, r };
  };
  return {
    deps,
    run,
    select,
    reader,
    snapshots: () => snapshots,
    evidence: (v: typeof evidence) => {
      evidence = v;
    },
    ai: (v: ProjectAiObservation) => {
      ai = v;
    },
    storage: (v: typeof storage) => {
      storage = v;
    },
    assigned: (v: boolean) => {
      assigned = v;
    },
    visible: (v: boolean) => {
      visible = v;
    },
  };
}
const supplied = new Map([["logo-png", png]]);
function subject(
  r: Awaited<ReturnType<ReturnType<typeof setup>["select"]>>["r"],
  kind: string,
  ref?: string,
) {
  const i = r.operational.items.find(
    (i) =>
      i.subject.kind === kind &&
      (ref === undefined || ("ref" in i.subject && i.subject.ref === ref)),
  );
  if (!i) throw Error(`missing ${kind}`);
  return i;
}

describe("B3 bounded portable archive", () => {
  it("reads exact declared bytes; native V1 archive cannot be confused with project", () => {
    const b = b3Fixture();
    const verified = readProjectArchive(archiveOf(b), { choices: [] });
    expect(verified.supplied.get("logo-png")).toEqual(png);
    expect(JSON.parse(verified.text).bundle).toEqual(b);
    expect(() =>
      readProjectArchive(writeChatbotZip(new Map([["chatbot.json", Buffer.from("{}")]])), {
        choices: [],
      }),
    ).toThrow();
  });
  it.each(["secretValues", "organizationId", "planHash", "bundle"])(
    "rejects foreign metadata %s",
    (k) => {
      expect(() =>
        readProjectArchive(archiveOf(b3Fixture()), { choices: [], [k]: "bad" }),
      ).toThrow();
    },
  );
  it("rejects extra entries, missing entries, wrong length/hash and hidden project content", () => {
    const b = b3Fixture();
    expect(() => readProjectArchive(archiveOf(b, []), { choices: [] })).toThrow();
    expect(() =>
      readProjectArchive(
        archiveOf(b, [
          ["assets/logo.png", png],
          ["assets/extra.png", png],
        ]),
        { choices: [] },
      ),
    ).toThrow();
    const bad = Buffer.from(png);
    bad.writeUInt8(bad.readUInt8(bad.length - 1) ^ 1, bad.length - 1);
    expect(() =>
      readProjectArchive(archiveOf(b, [["assets/logo.png", bad]]), { choices: [] }),
    ).toThrow();
    const damaged = archiveOf(b);
    damaged.writeUInt8(damaged.readUInt8(50) ^ 1, 50);
    expect(() => readProjectArchive(damaged, { choices: [] })).toThrow();
  });
  it("rejects a package outside its dedicated path and archive traversal", () => {
    const b = b3Fixture();
    withPackage(b, pack.bytes);
    b.spec.dependencies.assets[1].archivePath = "assets/template.zip";
    expect(() =>
      readProjectArchive(
        archiveOf(b, [
          ["assets/logo.png", png],
          ["assets/template.zip", pack.bytes],
        ]),
        { choices: [] },
      ),
    ).toThrow();
    expect(() => archiveOf(b, [["assets/../foo", png]])).toThrow();
  });
});

describe("B3 operational candidates", () => {
  it("checks actual bytes, selected template, direct grant, lower-bound storage and capacity; no receipt or private facts", async () => {
    const f = setup();
    const { r, body } = await f.select(b3Fixture(), supplied);
    expect(r.operational.status).toBe("candidates_checked");
    for (const kind of ["template", "asset", "response_ai", "capacity", "storage"])
      expect(subject(r, kind).state).toBe("candidate_checked");
    expect(r.operational.readyToProvision).toBe(false);
    expect(Object.keys(r).sort()).toEqual([
      "draft",
      "functional",
      "ok",
      "operational",
      "preview",
      "structure",
    ]);
    expect(JSON.stringify(r)).not.toMatch(
      /PRIVATE_|planHash|expiresAt|structuralTargets|proof|value_required_at_commit/,
    );
    expect(f.snapshots()).toBe(2);
    const old = await resolveProjectFunctional(f.deps, actor, JSON.stringify(body));
    expect(old).toEqual({
      ok: true,
      preview: r.preview,
      draft: r.draft,
      structure: r.structure,
      functional: r.functional,
    });
    const again = await f.run({ ...body, choices: [...body.choices].reverse() }, supplied);
    expect(again).toEqual(r);
  });
  it("JSON never attests image bytes", async () => {
    const { r } = await setup().select();
    expect(subject(r, "asset").code).toBe("asset_bytes_required");
    expect(r.operational.status).toBe("resolution_required");
  });
  it("checks actual MIME rather than trusting digest or extension", async () => {
    const b = b3Fixture(),
      wrong = Buffer.from("not a PNG");
    Object.assign(b.spec.dependencies.assets[0], { sizeBytes: wrong.length, sha256: sha(wrong) });
    const { r } = await setup().select(b, new Map([["logo-png", wrong]]));
    expect(subject(r, "asset").code).toBe("asset_native_format_invalid");
    expect(r.operational.status).toBe("blocked");
  });
  it("a corrupt stored package invalidates the candidate even with correct catalog metadata", async () => {
    const f = setup();
    const { body, r } = await f.select(b3Fixture(), supplied);
    f.evidence(null);
    const changed = await f.run(body, supplied);
    expect(changed.ok && changed.operational.status).toBe("resolution_required");
    expect(changed.ok && changed.operational.operationalHash).not.toBe(
      r.operational.operationalHash,
    );
  });
  it("available exact package is verified but remains an installation candidate", async () => {
    const f = setup();
    f.assigned(false);
    const { r } = await f.select(b3Fixture(), supplied);
    expect(subject(r, "template").state).toBe("candidate_checked");
    expect(r.structure.items.find((i) => i.subject.kind === "template")?.state).toBe(
      "installation_candidate",
    );
  });
  it("checks supplied package equivalence; altered extra asset is not an implicit replacement", async () => {
    const b = b3Fixture();
    withPackage(b, pack.bytes);
    const bytes = new Map([...supplied, ["package-file", pack.bytes]]);
    const { r } = await setup().select(b, bytes);
    expect(subject(r, "asset", "package-file").code).toBe("template_supplied_package_equivalent");
    const tampered = writeBundleTemplateZip(
      new Map([...pack.files, ["extra.js", Buffer.from("other")]]),
    );
    const b2 = b3Fixture();
    withPackage(b2, tampered);
    const changed = await setup().select(b2, new Map([...supplied, ["package-file", tampered]]));
    expect(subject(changed.r, "asset", "package-file").state).toBe("blocked");
  });
  it("declared but untransported package requires explicit reuse and verified local bytes", async () => {
    const b = b3Fixture();
    withPackage(b, pack.bytes);
    delete b.spec.dependencies.assets[1].archivePath;
    const f = setup();
    const { r } = await f.select(b, supplied);
    expect(subject(r, "asset", "package-file").code).toBe("template_local_reuse_verified");
    f.evidence(null);
    const failed = await f.select(b, supplied);
    expect(subject(failed.r, "asset", "package-file").state).toBe("resolution_required");
  });
  it("verified incoming ZIP without local catalog identity does not authorize an installation", async () => {
    const f = setup();
    f.visible(false);
    const b = b3Fixture();
    withPackage(b, pack.bytes);
    const { r } = await f.select(b, new Map([...supplied, ["package-file", pack.bytes]]));
    expect(r.operational.status).not.toBe("candidates_checked");
    expect(subject(r, "asset", "package-file").state).toBe("resolution_required");
    expect(f.reader).not.toHaveBeenCalled();
  });
  it("inherit and direct preference matching the effective response default are metadata candidates", async () => {
    const f = setup();
    f.ai({
      ...defaultAi,
      response: { source: "usage_model", state: "review" },
      responseTarget: { providerId: "PRIVATE_PROVIDER_B3", model: "deepseek-flash" },
    });
    const same = await f.select(b3Fixture(), supplied);
    expect(subject(same.r, "response_ai").state).toBe("candidate_checked");
    const b = b3Fixture();
    b.spec.project.ai = { mode: "inherit" };
    f.ai({
      ...defaultAi,
      exact: "not_requested",
      response: { source: "usage_cluster", state: "review" },
    });
    expect(subject((await f.select(b, supplied)).r, "response_ai").code).toBe(
      "ai_inherited_route_metadata_checked",
    );
  });
  it("does not imply that a preferred model overrides the usage cluster", async () => {
    const f = setup();
    f.ai({ ...defaultAi, response: { source: "usage_cluster", state: "review" } });
    const { r } = await f.select(b3Fixture(), supplied);
    expect(subject(r, "response_ai").code).toBe(
      "ai_effective_response_override_requires_resolution",
    );
  });
  it("rechecks quota using exact integer arithmetic; a changed observation changes B3 hash", async () => {
    const f = setup();
    const { r, body } = await f.select(b3Fixture(), supplied);
    f.storage({ max: "9007199254740993000", used: "9007199254740992999" });
    const changed = await f.run(body, supplied);
    expect(changed.ok && changed.operational.status).toBe("blocked");
    expect(changed.ok && changed.operational.operationalHash).not.toBe(
      r.operational.operationalHash,
    );
  });
  it("rejects secret values, foreign actor choices and native targets in the envelope", async () => {
    const f = setup();
    const { body } = await f.select(b3Fixture(), supplied);
    for (const key of [
      "secretValues",
      "planHash",
      "targetId",
      "organizationId",
      "operationalHash",
    ]) {
      const res = await f.run({ ...body, [key]: "PRIVATE" });
      expect(!res.ok && res.status).toBe(400);
    }
    const foreign = await f.run(body, supplied, { ...actor, organizationId: "org-b" });
    expect(!foreign.ok && foreign.status).toBe(409);
  });
  it("webhook mapping is checked only as disabled candidate; slots deferred without values", async () => {
    const { r } = await setup().select(b3Fixture("catalog-test", true), supplied);
    expect(subject(r, "webhook").code).toBe("webhook_mapping_checked_disabled_only");
    expect(subject(r, "secret").state).toBe("value_required_at_commit");
    expect(r.draft.activation.webhooks).toBe("disabled_only");
    expect(JSON.stringify(r)).not.toContain("example.invalid/reservations");
  });
});
