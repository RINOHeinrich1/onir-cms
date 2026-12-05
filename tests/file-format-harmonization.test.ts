import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import { resolveUploadConstraints } from "@/application/use-cases/fiches/resources/resolve-upload-constraints";
import { validateDataResources } from "@/application/use-cases/fiches/resources/validate-data-resources";
import { detectAttachmentMime } from "@/domain/attachment-inspection";
import { dataFileConstraints, fileUploadConstraintError } from "@/domain/data-file-constraints";
import {
  attachmentExtension,
  DEFAULT_FILE_CONSTRAINTS,
  normalizeFileConstraints,
} from "@/domain/entities/attachment";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import { ficheResourceExtension, hasFicheResourceSignature } from "@/domain/fiche-resource";
import { FILE_FORMATS, FILE_MIMES } from "@/domain/file-formats";
import { validateTemplateData } from "@/domain/validate-template-data";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { ficheImageSource } from "@/lib/fiche-image";

const org = "11111111-1111-1111-1111-111111111111";
const other = "22222222-2222-2222-2222-222222222222";
const key = (extension: string, id = other, tenant = org) =>
  `orgs/${tenant}/fiche-resources/${id}.${extension}`;
const field: TemplateField = {
  name: "support",
  label: "Support",
  type: "file",
  required: true,
  file: { accept: ["audio/mpeg", "application/pdf"], maxFiles: 2, maxBytes: 100 },
};
const definition: TemplateDefinition = {
  key: "cours",
  label: "Cours",
  description: "",
  systemPrompt: "",
  renderTemplate: "",
  fields: [field],
};
const nested: TemplateDefinition = {
  ...definition,
  key: "catalogue",
  fields: [
    { name: "cours", label: "Cours", type: "tableau_de_fiches", ficheKey: "cours", required: true },
  ],
  subFiches: [definition],
};

async function rejects(action: () => Promise<unknown>, message: string) {
  let error = "";
  try {
    await action();
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  expect(error.includes(message)).toBe(true);
}

describe("harmonisation des fichiers", () => {
  it("unifie le catalogue de stockage, de collecte et de schéma, sans élargir le défaut historique", () => {
    expect(FILE_MIMES.length).toBe(13);
    expect(DEFAULT_FILE_CONSTRAINTS.accept).toEqual([
      "image/jpeg",
      "image/png",
      "image/webp",
      "application/pdf",
    ]);
    for (const mime of FILE_MIMES) {
      expect(attachmentExtension(mime)).toBe(FILE_FORMATS[mime].extension);
      expect(ficheResourceExtension(mime)).toBe(FILE_FORMATS[mime].extension);
      expect(normalizeFileConstraints({ accept: [mime] }).ok).toBe(true);
    }
    expect(normalizeFileConstraints({ accept: ["image/svg+xml"] }).ok).toBe(false);
    expect(normalizeFileConstraints({ accept: [] }).ok).toBe(false);
  });
  it("détecte les nouveaux formats dans les deux canaux", () => {
    for (const [mime, bytes] of [
      ["image/gif", Buffer.from("GIF89a")],
      ["image/avif", Buffer.from("0000ftypavif")],
      ["audio/mpeg", Buffer.from("ID3example")],
      ["audio/wav", Buffer.from("RIFF0000WAVE")],
      ["audio/ogg", Buffer.from("OggS")],
      ["video/mp4", Buffer.from("0000ftypmp42")],
      ["video/webm", Buffer.from([0x1a, 0x45, 0xdf, 0xa3])],
      ["text/plain", Buffer.from("Texte UTF-8")],
      [
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Buffer.concat([
          Buffer.from([0x50, 0x4b, 0x03, 0x04]),
          Buffer.from("[Content_Types].xml word/document.xml"),
        ]),
      ],
    ] as const) {
      expect(detectAttachmentMime(bytes)).toBe(mime);
      expect(hasFicheResourceSignature(bytes, mime)).toBe(true);
    }
    expect(hasFicheResourceSignature(Buffer.from("<html>"), "application/pdf")).toBe(false);
  });
  it("garde les contraintes historiques de la galerie", () => {
    const photo = dataFileConstraints({ type: "file" }, true);
    expect(photo.accept.every((mime) => mime.startsWith("image/"))).toBe(true);
    expect(photo.maxBytes).toBe(6 * 1024 * 1024);
    expect(photo.maxFiles).toBe(1);
    expect(fileUploadConstraintError(dataFileConstraints(field), "audio/mpeg", 101) !== null).toBe(
      true,
    );
    expect(fileUploadConstraintError(dataFileConstraints(field), "video/mp4", 99) !== null).toBe(
      true,
    );
  });
  it("conserve les listes de ressources seulement en alimentation, y compris dans les sous-fiches", () => {
    const data = { cours: [{ support: [key("mp3"), key("pdf")] }] };
    expect(validateTemplateData(nested, data, {}, true)).toEqual({ ok: true, value: data });
    expect(validateTemplateData(definition, { support: [key("mp3")] }).ok).toBe(false);
    expect(validateTemplateData(definition, { support: ["a", "b", "c"] }, {}, true).ok).toBe(false);
    expect(validateTemplateData(definition, { support: ["a", "a"] }, {}, true).ok).toBe(false);
    expect(validateTemplateData(definition, { support: ["a", 1] }, {}, true).ok).toBe(false);
  });
  it("vérifie les métadonnées réelles et les contraintes dans une collection", async () => {
    const data = { cours: [{ support: [key("mp3"), key("pdf")] }] };
    const read = async (raw: string) => ({
      mime: raw.endsWith(".mp3") ? "audio/mpeg" : "application/pdf",
      sizeBytes: 90,
    });
    await validateDataResources(nested, data, org, read);
    await rejects(
      () =>
        validateDataResources(nested, data, org, async () => ({
          mime: "audio/mpeg",
          sizeBytes: 101,
        })),
      "Taille",
    );
    await rejects(() => validateDataResources(nested, data, org, async () => null), "introuvable");
    await rejects(
      () =>
        validateDataResources(nested, { cours: [{ support: key("mp4") }] }, org, async () => ({
          mime: "video/mp4",
          sizeBytes: 10,
        })),
      "Format",
    );
    await rejects(
      () =>
        validateDataResources(
          nested,
          { cours: [{ support: key("pdf", other, other) }] },
          org,
          read,
        ),
      "invalide",
    );
    await rejects(
      () =>
        validateDataResources(nested, { cours: [{ support: "javascript:alert(1)" }] }, org, read),
      "invalide",
    );
  });
  it("préserve les références historiques inchangées et les liens externes sans attester leur MIME", async () => {
    const old = { support: "ancienne-photo.png" };
    await validateDataResources(definition, old, org, undefined, old);
    await validateDataResources(
      definition,
      { support: "https://example.com/doc.pdf" },
      org,
      undefined,
    );
    await rejects(() => validateDataResources(definition, old, org, undefined), "invalide");
  });
  it("résout le champ par modèle et par snapshot, sans changer de tenant", async () => {
    const deps = {
      models: {
        findById: async (tenant: string) => (tenant === org ? nested : null),
        findByKey: async (tenant: string, modelKey: string) =>
          tenant === org && modelKey === "cours" ? definition : null,
      } as unknown as FicheCollecteRepository,
      fiches: {
        findById: async (tenant: string) => (tenant === org ? { definition: nested } : null),
      } as unknown as FicheRepository,
    };
    expect(
      await resolveUploadConstraints(deps, org, {
        modelId: "model",
        ficheId: null,
        fieldPath: "cours.support",
      }),
    ).toEqual(field.file);
    expect(
      await resolveUploadConstraints(deps, org, {
        modelId: null,
        ficheId: "fiche",
        fieldPath: "cours.support",
      }),
    ).toEqual(field.file);
    await rejects(
      () =>
        resolveUploadConstraints(deps, other, {
          modelId: "model",
          ficheId: null,
          fieldPath: "cours.support",
        }),
      "introuvable",
    );
    await rejects(
      () =>
        resolveUploadConstraints(deps, org, {
          modelId: "model",
          ficheId: null,
          fieldPath: "cours",
        }),
      "n'accepte pas",
    );
  });
  it("sert les documents en téléchargement et trouve une image dans une liste mixte", () => {
    expect(
      ficheResourceResponse({ data: Buffer.from("texte"), contentType: "text/plain" }, null)
        .headers.get("content-disposition")
        ?.includes("attachment"),
    ).toBe(true);
    expect(
      ficheResourceResponse(
        { data: Buffer.from("ID3"), contentType: "audio/mpeg" },
        null,
      ).headers.get("content-disposition"),
    ).toBe("inline");
    expect(
      ficheImageSource([field], { support: [key("pdf"), key("png")] })?.includes(
        encodeURIComponent(key("png")),
      ),
    ).toBe(true);
  });
  it("écrit et relit un document texte dans le namespace privé sur disque", async () => {
    const directory = await mkdtemp(join(tmpdir(), "file-harmonization-"));
    try {
      const storage = diskMediaStorage(directory);
      const data = Buffer.from("texte UTF-8");
      const saved = await storage.save({
        data,
        contentType: "text/plain",
        organizationId: org,
        namespace: "fiche-resource",
      });
      expect(saved.endsWith(".txt")).toBe(true);
      expect(await storage.read(saved)).toBeNull();
      expect(await storage.read(saved, "fiche-resource")).toEqual({
        data,
        contentType: "text/plain",
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
