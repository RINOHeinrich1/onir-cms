import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  readBundleTemplateZip,
  readChatbotZip,
  writeBundleTemplateZip,
  writeChatbotZip,
} from "@/infrastructure/archive/chatbot-bundle-zip";
import {
  createArchiveCapture,
  readBundleArchive,
} from "@/infrastructure/chatbot-bundle/archive-transport";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";

const manifest = () => Buffer.from('{"test":true}');
const files = () =>
  new Map([
    ["chatbot.json", manifest()],
    ["assets/a.png", Buffer.from("binary")],
  ]);
const central = (zip: Buffer) => zip.readUInt32LE(zip.length - 6);

describe("B06.A bounded ZIP transport", () => {
  it("round trips deterministically and accepts ordinary DEFLATE", () => {
    const input = files();
    const zip = writeChatbotZip(input);
    expect(writeChatbotZip(input)).toEqual(zip);
    expect(readChatbotZip(zip)).toEqual(input);
    const deflated = Buffer.from(zipSync(Object.fromEntries(input), { level: 6 }));
    expect(readChatbotZip(deflated)).toEqual(input);
  });
  it("rejects traversal, ambiguous names, path collisions and unknown roots", () => {
    for (const path of [
      "assets/../a",
      "assets/a\\b",
      "assets//a",
      "other/a",
      "assets/CON",
      "assets/a.",
    ]) {
      expect(() =>
        writeChatbotZip(
          new Map([
            ["chatbot.json", manifest()],
            [path, Buffer.from("x")],
          ]),
        ),
      ).toThrow();
    }
    const input = files();
    input.set("assets/A.png", Buffer.from("x"));
    expect(() => writeChatbotZip(input)).toThrow();
    input.delete("assets/A.png");
    input.set("assets/a.png/child", Buffer.from("x"));
    expect(() => writeChatbotZip(input)).toThrow();
  });
  it("rejects nonmatching central and local names, duplicate paths and links", () => {
    const zip = writeChatbotZip(files());
    const mismatched = Buffer.from(zip);
    mismatched[30] = 0x78;
    expect(() => readChatbotZip(mismatched)).toThrow();
    const link = Buffer.from(zip);
    link.writeUInt32LE(0xa0000000, central(link) + 38);
    expect(() => readChatbotZip(link)).toThrow();
    const duplicate = writeChatbotZip(
      new Map([
        ["chatbot.json", manifest()],
        ["assets/a", Buffer.from("x")],
        ["assets/b", Buffer.from("x")],
      ]),
    );
    // Both local and central names altered: duplicate detection must still fail.
    const first = central(duplicate);
    const second = first + 46 + "chatbot.json".length;
    const third = second + 46 + "assets/a".length;
    duplicate[third + 46 + "assets/".length] = 0x61;
    duplicate[duplicate.readUInt32LE(third + 42) + 30 + "assets/".length] = 0x61;
    expect(() => readChatbotZip(duplicate)).toThrow();
  });
  it("rejects oversized declared output before inflation and lies about actual output", () => {
    const zip = Buffer.from(zipSync({ "chatbot.json": Buffer.alloc(100_000, 0x61) }, { level: 9 }));
    const oversized = Buffer.from(zip);
    oversized.writeUInt32LE(6 * 1024 * 1024, 22);
    oversized.writeUInt32LE(6 * 1024 * 1024, central(oversized) + 24);
    expect(() => readChatbotZip(oversized)).toThrow();
    zip.writeUInt32LE(16, 22);
    zip.writeUInt32LE(16, central(zip) + 24);
    expect(() => readChatbotZip(zip)).toThrow();
  });
  it("rejects CRC corruption, appended bytes, hidden records and truncated archives", () => {
    const zip = writeChatbotZip(files());
    const corrupt = Buffer.from(zip);
    corrupt[30 + "chatbot.json".length] = corrupt[30 + "chatbot.json".length]! ^ 1;
    expect(() => readChatbotZip(corrupt)).toThrow();
    expect(() => readChatbotZip(Buffer.concat([zip, Buffer.from("extra")]))).toThrow();
    expect(() => readChatbotZip(zip.subarray(0, -1))).toThrow();
    const hidden = Buffer.from(zip);
    hidden.writeUInt32LE(1, central(hidden) + 42);
    expect(() => readChatbotZip(hidden)).toThrow();
  });
});

const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sha256 = createHash("sha256").update(bytes).digest("hex");
function bundle() {
  const doc = JSON.parse(
    readFileSync("public/chatbot-bundles/chatbot-bundle-inform-v1.json", "utf8"),
  );
  doc.dependencies.templates.push({
    ref: "template-1",
    publisherId: "demo",
    key: "demo",
    version: "1.0.0",
  });
  doc.chatbot.channels.page.templateRef = "template-1";
  doc.chatbot.channels.page.params.photo = { $asset: "asset-param-1" };
  doc.dependencies.assets.push({
    ref: "asset-param-1",
    kind: "template_param",
    fileName: "asset-param-1.png",
    mime: "image/png",
    sizeBytes: bytes.length,
    sha256,
  });
  return doc;
}
describe("B06.A native manifest transport", () => {
  it("uses the exact V1 parser and attaches only verified bytes", () => {
    const doc = bundle();
    expect(parseBundle(JSON.stringify(doc)).ok).toBe(true);
    const capture = createArchiveCapture();
    capture.capture(sha256, bytes);
    const out = capture.assemble(JSON.stringify(doc));
    expect(parseBundle(out.text).ok).toBe(true);
    const read = readBundleArchive(out.archive);
    expect(read.text).toBe(out.text);
    expect(read.archiveDigest).toBe(out.archiveDigest);
    expect(read.supplied.get("asset-param-1")).toEqual(bytes);
    expect(JSON.parse(read.text).dependencies.assets[0].archivePath).toBe(
      "assets/asset-param-1.png",
    );
  });
  it("fails closed on missing, tampered, or undeclared files", () => {
    const doc = bundle();
    const capture = createArchiveCapture();
    expect(() => capture.assemble(JSON.stringify(doc))).toThrow();
    capture.capture(sha256, bytes);
    const out = capture.assemble(JSON.stringify(doc));
    const entries = readChatbotZip(out.archive);
    entries.set("assets/extra.png", bytes);
    expect(() => readBundleArchive(writeChatbotZip(entries))).toThrow();
    entries.delete("assets/extra.png");
    entries.set("assets/asset-param-1.png", Buffer.alloc(bytes.length));
    expect(() => readBundleArchive(writeChatbotZip(entries))).toThrow();
    entries.delete("assets/asset-param-1.png");
    expect(() => readBundleArchive(writeChatbotZip(entries))).toThrow();
  });
  it("includes a verified inner package, rejects missing or invalid package bytes", () => {
    const doc = bundle();
    const pkg = writeBundleTemplateZip(
      new Map([
        ["onirtech.template.json", Buffer.from("{}")],
        ["src/index.js", Buffer.from("export {};")],
      ]),
    );
    const digest = createHash("sha256").update(pkg).digest("hex");
    doc.dependencies.templates[0].packageAssetRef = "package-1";
    doc.dependencies.assets.push({
      ref: "package-1",
      kind: "template_package",
      fileName: "demo.onirtech-template",
      mime: "application/zip",
      sizeBytes: pkg.length,
      sha256: digest,
    });
    const capture = createArchiveCapture();
    capture.capture(sha256, bytes);
    expect(() => capture.assemble(JSON.stringify(doc))).toThrow();
    capture.capture(digest, pkg);
    expect(parseBundle(JSON.stringify(doc)).ok).toBe(true);
    const result = readBundleArchive(capture.assemble(JSON.stringify(doc)).archive);
    expect(result.supplied.get("package-1")).toEqual(pkg);
    expect(readBundleTemplateZip(pkg).get("src/index.js")).toEqual(Buffer.from("export {};"));
    expect(JSON.parse(result.text).dependencies.assets[1].archivePath).toBe(
      "templates/demo.onirtech-template",
    );
    doc.dependencies.assets[1].sizeBytes = bytes.length;
    doc.dependencies.assets[1].sha256 = sha256;
    expect(() => capture.assemble(JSON.stringify(doc))).toThrow();
  });
});
