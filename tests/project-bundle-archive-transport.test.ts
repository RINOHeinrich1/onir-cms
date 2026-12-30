import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseProjectBundleExportOptions } from "@/application/use-cases/project-bundle/export-project-bundle";
import { writeProjectZip } from "@/infrastructure/archive/chatbot-bundle-zip";
import {
  createProjectArchiveCapture,
  readFinalProjectArchive,
  readProjectCommitArchive,
} from "@/infrastructure/project-bundle/project-archive";

const example = JSON.parse(
  readFileSync("docs/examples/project-bundle-assistant-v1.json", "utf8"),
) as { spec: { dependencies: { assets: unknown[] } } };

function archiveFor(doc: unknown): Buffer {
  return writeProjectZip(new Map([["project.json", Buffer.from(JSON.stringify(doc), "utf8")]]));
}

describe("R4 — transport archive projet", () => {
  it("valide les métadonnées de commit et restitue project.json", () => {
    const archive = archiveFor(example);
    const metadata = {
      choices: [],
      basisHash: `sha256:${"a".repeat(64)}`,
      planHash: `sha256:${"b".repeat(64)}`,
      confirmation: { expiresAt: "2099-01-01T00:00:00.000Z", proof: "c".repeat(64) },
      idempotencyKey: randomUUID(),
      secretValues: [],
    };
    const read = readProjectCommitArchive(archive, metadata);
    expect(JSON.parse(read.bundleText)).toEqual(example);
    expect(read.supplied.size).toBe(0);
  });

  it("refuse une métadonnée hors contrat, un bundle ou un fichier supplémentaire", () => {
    const archive = archiveFor(example);
    const metadata = {
      choices: [],
      basisHash: `sha256:${"a".repeat(64)}`,
      planHash: `sha256:${"b".repeat(64)}`,
      confirmation: { expiresAt: "2099-01-01T00:00:00.000Z", proof: "c".repeat(64) },
      idempotencyKey: randomUUID(),
      secretValues: [],
    };
    expect(() => readProjectCommitArchive(archive, { ...metadata, bundle: example })).toThrow();
    expect(() => readProjectCommitArchive(archive, { choices: [] })).toThrow();
    const extra = writeProjectZip(
      new Map([
        ["project.json", Buffer.from(JSON.stringify(example), "utf8")],
        ["assets/extra.png", Buffer.from("x")],
      ]),
    );
    expect(() => readProjectCommitArchive(extra, metadata)).toThrow();
  });

  it("refuse un asset déclaré sans entrée puis l’assemble avec des octets vérifiés", () => {
    const capture = createProjectArchiveCapture();
    const data = Buffer.from("fake-bytes");
    const digest = createHash("sha256").update(data).digest("hex");
    const doc = JSON.parse(JSON.stringify(example)) as {
      spec: {
        dependencies: {
          assets: {
            ref: string;
            kind: string;
            fileName: string;
            mime: string;
            sizeBytes: number;
            sha256: string;
            archivePath?: string;
          }[];
          models: { definition: { fields: unknown[] } }[];
          modelVersions: { definition: { fields: unknown[] } }[];
        };
        records: {
          ref: string;
          modelRef: string;
          data: Record<string, unknown>;
          scope: { mode: string };
        }[];
      };
    };
    const photoField = { name: "photo", label: "Photo", type: "image", required: false };
    for (const model of doc.spec.dependencies.models)
      model.definition.fields.push(structuredClone(photoField));
    for (const version of doc.spec.dependencies.modelVersions)
      version.definition.fields.push(structuredClone(photoField));
    doc.spec.dependencies.assets = [
      {
        ref: "asset-1",
        kind: "fiche_resource",
        fileName: "asset-1.png",
        mime: "image/png",
        sizeBytes: data.length,
        sha256: digest,
      },
    ];
    doc.spec.records = [
      {
        ref: "record-1",
        modelRef: "connaissances-assistant",
        data: { titre: "T", contenu: "C", photo: { $asset: "asset-1" } },
        scope: { mode: "global" },
      },
    ];
    expect(() => capture.assemble(JSON.stringify(doc))).toThrow();
    capture.capture(digest, data);
    const assembled = capture.assemble(JSON.stringify(doc));
    expect(assembled.archive.byteLength).toBeGreaterThan(0);
    const read = readFinalProjectArchive(assembled.archive, {});
    expect(read.supplied.size).toBe(1);
    expect(parseProjectBundleExportOptions({ acknowledgeSensitiveContent: true })).toMatchObject({
      includeRecords: false,
      includeAssets: false,
      includeRecordAssets: false,
      includeTemplatePackages: false,
      includeAiPreference: true,
      includeWebhooks: true,
      transport: "json",
      selections: [],
    });
  });

  it("refuse les options incohérentes", () => {
    expect(() =>
      parseProjectBundleExportOptions({
        acknowledgeSensitiveContent: true,
        includeTemplatePackages: true,
        transport: "json",
      }),
    ).toThrow();
    expect(() =>
      parseProjectBundleExportOptions({
        acknowledgeSensitiveContent: true,
        includeRecordAssets: true,
      }),
    ).toThrow();
    expect(() =>
      parseProjectBundleExportOptions({
        acknowledgeSensitiveContent: true,
        includeRecords: false,
        selections: [{ modelRef: "m", recordId: randomUUID() }],
      }),
    ).toThrow();
    expect(() => parseProjectBundleExportOptions({ acknowledgeSensitiveContent: false })).toThrow();
  });
});
