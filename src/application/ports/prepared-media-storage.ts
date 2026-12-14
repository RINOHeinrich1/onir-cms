import type { MediaStorage } from "./media-storage";

/** Server-generated descriptor; never deserialize from a client DTO. */
export type PreparedMediaObject = {
  key: string;
  organizationId: string;
  namespace?: "fiche-resource";
  contentType: string;
  customExtension?: string;
  sizeBytes: number;
  sha256: string;
};

export type PrepareMediaInput = {
  organizationId: string;
  namespace?: "fiche-resource";
  customExtension?: string;
  contentType: string;
  data: Buffer;
};

/** The journal must be durably committed before calling putPrepared.
 * Unknown write outcomes must not be treated as confirmed absence.
 * A collision is an error, never an authorization to overwrite. */
export interface PreparedMediaStorage extends MediaStorage {
  prepare(input: PrepareMediaInput): PreparedMediaObject;
  putPrepared(object: PreparedMediaObject, data: Buffer): Promise<void>;
  /** Strict existence check: unavailable is an error, not false. */
  existsPrepared(object: PreparedMediaObject): Promise<boolean>;
}
