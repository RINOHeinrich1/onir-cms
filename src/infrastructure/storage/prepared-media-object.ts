import { createHash, randomUUID } from "node:crypto";
import type {
  PreparedMediaObject,
  PrepareMediaInput,
} from "@/application/ports/prepared-media-storage";
import { ficheResourceExtension } from "@/domain/fiche-resource";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BYTES = 10 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};
function extension(object: Omit<PreparedMediaObject, "key">): string {
  if (object.namespace === "fiche-resource") {
    const ext = ficheResourceExtension(object.contentType, object.customExtension);
    if (ext !== undefined) return ext;
  } else if (object.namespace === undefined && object.customExtension === undefined) {
    return EXTENSIONS[object.contentType] ?? "bin";
  }
  throw new Error("Ressource physique invalide");
}
function prefix(object: Omit<PreparedMediaObject, "key">): string {
  if (!UUID.test(object.organizationId)) throw new Error("Organisation invalide");
  return `orgs/${object.organizationId}/${object.namespace === "fiche-resource" ? "fiche-resources/" : ""}`;
}
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export function assertPreparedObject(object: PreparedMediaObject): void {
  const start = prefix(object);
  const end = `.${extension(object)}`;
  if (
    !object.key.startsWith(start) ||
    !object.key.endsWith(end) ||
    !UUID.test(object.key.slice(start.length, -end.length)) ||
    !Number.isSafeInteger(object.sizeBytes) ||
    object.sizeBytes < 1 ||
    object.sizeBytes > MAX_BYTES ||
    !/^[a-f0-9]{64}$/.test(object.sha256) ||
    !/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(object.contentType) ||
    object.contentType.length > 150
  )
    throw new Error("Objet physique préparé invalide");
}

export function prepareMediaObject(input: PrepareMediaInput): PreparedMediaObject {
  const { data, ...metadata } = input;
  const object = { ...metadata, sizeBytes: data.length, sha256: hash(data) };
  const prepared = { ...object, key: `${prefix(object)}${randomUUID()}.${extension(object)}` };
  assertPreparedObject(prepared);
  return prepared;
}

export function assertPreparedBytes(object: PreparedMediaObject, data: Buffer): void {
  assertPreparedObject(object);
  if (data.length !== object.sizeBytes || hash(data) !== object.sha256)
    throw new Error("Octets physiques non conformes à l'inventaire");
}
