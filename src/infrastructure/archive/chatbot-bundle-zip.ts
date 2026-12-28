import { inflateRawSync } from "node:zlib";
import { ValidationError } from "@/application/errors";

const MiB = 1024 * 1024;
export const CHATBOT_ZIP_LIMITS = {
  compressed: 100 * MiB,
  expanded: 250 * MiB,
  entries: 101, // 100 declared assets + chatbot.json (V1)
  entry: 100 * MiB,
  path: 240,
  depth: 8,
} as const;
export const TEMPLATE_ZIP_LIMITS = {
  compressed: 21 * MiB, // 20 MiB of content + bounded STORE headers
  expanded: 20 * MiB,
  entries: 500,
  entry: 10 * MiB,
  path: 240,
  depth: 8,
} as const;
type ZipProfile = "chatbot" | "project" | "template";
const limitsFor = (profile: ZipProfile) =>
  profile === "template" ? TEMPLATE_ZIP_LIMITS : CHATBOT_ZIP_LIMITS;
const manifestFor = (profile: ZipProfile) =>
  profile === "chatbot"
    ? "chatbot.json"
    : profile === "project"
      ? "project.json"
      : "onirtech.template.json";
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8 = 0x800;
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crcTable[(crc ^ byte) & 255] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function invalid(): never {
  throw new ValidationError("Archive chatbot invalide ou limites dépassées");
}
/** Deliberately narrow V1 transport profile: ASCII canonical relative paths,
 * no directory entries, extras, comments, encryption, descriptors or ZIP64.
 * Reject rather than guess the meaning of an ambiguous archive. */
function checkPath(path: string, profile: ZipProfile): void {
  const limits = limitsFor(profile);
  if (path === manifestFor(profile)) return;
  const parts = path.split("/");
  if (
    path.length > limits.path ||
    parts.length > limits.depth ||
    (profile !== "template" &&
      (parts.length < 2 || (parts[0] !== "assets" && parts[0] !== "templates"))) ||
    parts.some(
      (p) =>
        !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(p) ||
        p.endsWith(".") ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
    )
  )
    invalid();
}
function checkNames(paths: Iterable<string>, profile: ZipProfile): void {
  const seen = new Set<string>();
  let hasManifest = false;
  for (const path of paths) {
    if (path === manifestFor(profile)) hasManifest = true;
    checkPath(path, profile);
    const normalized = path.toLowerCase();
    if (seen.has(normalized)) invalid();
    seen.add(normalized);
  }
  if (!hasManifest) invalid();
  for (const path of seen) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      if (seen.has(parts.slice(0, i).join("/"))) invalid();
    }
  }
}
function checkSize(path: string, size: number, profile: ZipProfile): void {
  if (size <= 0 || size > (path === manifestFor(profile) ? 5 * MiB : limitsFor(profile).entry))
    invalid();
}
/** Deterministic STORE writer: no recompression of images/videos/packages,
 * no timestamps or private filesystem metadata. */
function writeZip(files: ReadonlyMap<string, Buffer>, profile: ZipProfile): Buffer {
  const limits = limitsFor(profile);
  if (files.size < 1 || files.size > limits.entries) invalid();
  checkNames(files.keys(), profile);
  let length = 22;
  let expanded = 0;
  for (const [path, data] of files) {
    checkSize(path, data.length, profile);
    length += 76 + 2 * Buffer.byteLength(path) + data.length;
    expanded += data.length;
  }
  if (length > limits.compressed || expanded > limits.expanded) invalid();
  const out = Buffer.alloc(length);
  const entries: { name: Buffer; data: Buffer; crc: number; offset: number }[] = [];
  let pos = 0;
  for (const [path, data] of files) {
    const name = Buffer.from(path, "ascii");
    const crc = crc32(data);
    entries.push({ name, data, crc, offset: pos });
    out.writeUInt32LE(LOCAL, pos);
    out.writeUInt16LE(20, pos + 4);
    out.writeUInt16LE(UTF8, pos + 6);
    out.writeUInt16LE(33, pos + 12); // 1980-01-01
    out.writeUInt32LE(crc, pos + 14);
    out.writeUInt32LE(data.length, pos + 18);
    out.writeUInt32LE(data.length, pos + 22);
    out.writeUInt16LE(name.length, pos + 26);
    name.copy(out, pos + 30);
    data.copy(out, pos + 30 + name.length);
    pos += 30 + name.length + data.length;
  }
  const start = pos;
  for (const { name, data, crc, offset } of entries) {
    out.writeUInt32LE(CENTRAL, pos);
    out.writeUInt16LE(20, pos + 4);
    out.writeUInt16LE(20, pos + 6);
    out.writeUInt16LE(UTF8, pos + 8);
    out.writeUInt16LE(33, pos + 14);
    out.writeUInt32LE(crc, pos + 16);
    out.writeUInt32LE(data.length, pos + 20);
    out.writeUInt32LE(data.length, pos + 24);
    out.writeUInt16LE(name.length, pos + 28);
    out.writeUInt32LE(offset, pos + 42);
    name.copy(out, pos + 46);
    pos += 46 + name.length;
  }
  out.writeUInt32LE(END, pos);
  out.writeUInt16LE(entries.length, pos + 8);
  out.writeUInt16LE(entries.length, pos + 10);
  out.writeUInt32LE(pos - start, pos + 12);
  out.writeUInt32LE(start, pos + 16);
  return out;
}

type Entry = {
  path: string;
  crc: number;
  size: number;
  packed: number;
  method: number;
  offset: number;
  flags: number;
  start: number;
  end: number;
};
/** Preflight all metadata and local/central consistency before any inflation.
 * Then bound actual output (not just attacker-controlled declared lengths).
 * In-memory only: no extraction to filesystem, no path traversal or symlinks. */
function readZip(data: Buffer, profile: ZipProfile): Map<string, Buffer> {
  const limits = limitsFor(profile);
  try {
    if (data.length < 22 || data.length > limits.compressed) invalid();
    const end = data.length - 22;
    if (
      data.readUInt32LE(end) !== END ||
      data.readUInt32LE(end + 4) !== 0 ||
      data.readUInt16LE(end + 20) !== 0
    )
      invalid();
    const count = data.readUInt16LE(end + 10);
    const start = data.readUInt32LE(end + 16);
    if (
      count < 1 ||
      count > limits.entries ||
      data.readUInt16LE(end + 8) !== count ||
      start + data.readUInt32LE(end + 12) !== end
    )
      invalid();
    const entries: Entry[] = [];
    let pos = start;
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (pos + 46 > end || data.readUInt32LE(pos) !== CENTRAL) invalid();
      const flags = data.readUInt16LE(pos + 8);
      const method = data.readUInt16LE(pos + 10);
      const crc = data.readUInt32LE(pos + 16);
      const packed = data.readUInt32LE(pos + 20);
      const size = data.readUInt32LE(pos + 24);
      const nameLength = data.readUInt16LE(pos + 28);
      const attrs = data.readUInt32LE(pos + 38);
      const offset = data.readUInt32LE(pos + 42);
      const unixType = (attrs >>> 16) & 0xf000;
      if (
        (flags & ~UTF8) !== 0 ||
        (method !== 0 && method !== 8) ||
        data.readUInt16LE(pos + 6) > 20 ||
        (attrs & 0x10) !== 0 ||
        (unixType !== 0 && unixType !== 0x8000) ||
        data.readUInt16LE(pos + 30) !== 0 ||
        data.readUInt16LE(pos + 32) !== 0 ||
        data.readUInt16LE(pos + 34) !== 0 ||
        nameLength < 1 ||
        nameLength > limits.path ||
        pos + 46 + nameLength > end ||
        offset + 30 > start ||
        packed < 1 ||
        (method === 0 && packed !== size)
      )
        invalid();
      const name = data.subarray(pos + 46, pos + 46 + nameLength);
      const path = name.toString("latin1");
      checkPath(path, profile);
      checkSize(path, size, profile);
      total += size;
      if (total > limits.expanded) invalid();
      if (
        data.readUInt32LE(offset) !== LOCAL ||
        data.readUInt16LE(offset + 4) > 20 ||
        data.readUInt16LE(offset + 6) !== flags ||
        data.readUInt16LE(offset + 8) !== method ||
        data.readUInt32LE(offset + 14) !== crc ||
        data.readUInt32LE(offset + 18) !== packed ||
        data.readUInt32LE(offset + 22) !== size ||
        data.readUInt16LE(offset + 26) !== nameLength ||
        data.readUInt16LE(offset + 28) !== 0 ||
        !data.subarray(offset + 30, offset + 30 + nameLength).equals(name)
      )
        invalid();
      const payloadStart = offset + 30 + nameLength;
      const payloadEnd = payloadStart + packed;
      if (payloadEnd > start) invalid();
      entries.push({
        path,
        crc,
        size,
        packed,
        method,
        offset,
        flags,
        start: payloadStart,
        end: payloadEnd,
      });
      pos += 46 + nameLength;
    }
    if (pos !== end) invalid();
    checkNames(
      entries.map((e) => e.path),
      profile,
    );
    let next = 0;
    for (const entry of [...entries].sort((a, b) => a.offset - b.offset)) {
      if (entry.offset !== next) invalid(); // no overlap, hidden records or preamble
      next = entry.end;
    }
    if (next !== start) invalid();
    const files = new Map<string, Buffer>();
    for (const entry of entries) {
      const payload = data.subarray(entry.start, entry.end);
      let bytes: Buffer;
      if (entry.method === 0) bytes = Buffer.from(payload);
      else {
        // info exposes consumed input; reject trailing bytes after deflate stream.
        const decoded = inflateRawSync(payload, { maxOutputLength: entry.size, info: true });
        // Node's zlib types may model info:true as Buffer; runtime returns engine+buffer.
        const result = decoded as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        if (result.engine.bytesWritten !== payload.length) invalid();
        bytes = result.buffer;
      }
      if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) invalid();
      files.set(entry.path, bytes);
    }
    return files;
  } catch {
    return invalid();
  }
}

export function writeChatbotZip(files: ReadonlyMap<string, Buffer>): Buffer {
  return writeZip(files, "chatbot");
}
export function readChatbotZip(data: Buffer): Map<string, Buffer> {
  return readZip(data, "chatbot");
}
/** Dedicated bounded profile for an inner package, not the legacy unzipSync. */
export function writeBundleTemplateZip(files: ReadonlyMap<string, Buffer>): Buffer {
  return writeZip(files, "template");
}
export function readBundleTemplateZip(data: Buffer): Map<string, Buffer> {
  return readZip(data, "template");
}

/** Same bounded transport, independent manifest. Never accepts chatbot.json. */
export function readProjectZip(data: Buffer): Map<string, Buffer> {
  return readZip(data, "project");
}
export function writeProjectZip(files: ReadonlyMap<string, Buffer>): Buffer {
  return writeZip(files, "project");
}
