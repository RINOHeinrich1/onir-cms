import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";
import { conversationSourcePayload } from "@/application/use-cases/chat/conversation-source-dto";
import {
  conversationSourceContext,
  projectConversationSource,
} from "@/application/use-cases/chat/conversation-source-projection";
import { readFicheResource } from "@/application/use-cases/fiches/resources/read-fiche-resource";
import { validateDataResources } from "@/application/use-cases/fiches/resources/validate-data-resources";
import {
  conversationSourcesBlock,
  parseConversationSources,
  parseStoredSourceResource,
} from "@/domain/conversation-sources";
import {
  dataFileAcceptAttribute,
  dataFileConstraints,
  fileUploadConstraintError,
} from "@/domain/data-file-constraints";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import {
  ficheResourceExtension,
  ficheResourceForField,
  ficheResourceKeyInfo,
} from "@/domain/fiche-resource";
import {
  type FileFieldConstraints,
  fileFieldAccepts,
  normalizeFileConstraints,
} from "@/domain/file-field-constraints";
import {
  customFileExtensionAllowed,
  customFileExtensionFromName,
  OPAQUE_FILE_MIME,
} from "@/domain/file-formats";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { verifySourceResourceAccess } from "@/lib/conversation-source-token";

const org = "11111111-1111-1111-1111-111111111111";
const id = "22222222-2222-2222-2222-222222222222";
const linkId = "33333333-3333-3333-3333-333333333333";
const key = `orgs/${org}/fiche-resources/${id}.opaque-glb`;
const constraints: FileFieldConstraints = {
  accept: [],
  customExtensions: ["glb"],
  maxFiles: 1,
  maxBytes: 100,
};
const field = {
  name: "modele",
  label: "Modèle 3D",
  type: "file" as const,
  required: false,
  file: constraints,
};
const definition: TemplateDefinition = {
  key: "maison",
  label: "Maison",
  description: "",
  systemPrompt: "",
  renderTemplate: "",
  fields: [field],
};

beforeAll(() => {
  vi.stubEnv("SESSION_SECRET", "custom-fiche-resources-test-secret");
});

describe("formats opaques et liberté de rendu", () => {
  it("normalise des extensions explicites sans élargir les MIME natifs", () => {
    expect(normalizeFileConstraints({ ...constraints, customExtensions: [".GLB", "glb"] })).toEqual(
      { ok: true, value: constraints },
    );
    for (const extension of [
      "*",
      "../glb",
      "a/b",
      "jpg",
      "pdf",
      'a"b',
      "a;b",
      "a.b",
      "a".repeat(17),
    ]) {
      expect(normalizeFileConstraints({ ...constraints, customExtensions: [extension] }).ok).toBe(
        false,
      );
    }
    expect(normalizeFileConstraints({ ...constraints, customExtensions: [] }).ok).toBe(false);
    expect(customFileExtensionFromName("C:\\fakepath\\Maison.GLB")).toBe("glb");
    expect(customFileExtensionFromName("maison.pdf")).toBe(undefined);
    expect(customFileExtensionAllowed("glb", "")).toBe(false);
    expect(customFileExtensionAllowed("glb", "stl, GLB")).toBe(true);
    expect(customFileExtensionAllowed("glb", "*")).toBe(false);
    expect(dataFileAcceptAttribute(constraints)).toBe(".glb");
  });
  it("distingue les canaux et refuse un format non autorisé ou une taille excessive", () => {
    expect(fileFieldAccepts(constraints, OPAQUE_FILE_MIME)).toBe(false);
    expect(fileUploadConstraintError(constraints, OPAQUE_FILE_MIME, 10, "glb")).toBeNull();
    expect(fileUploadConstraintError(constraints, OPAQUE_FILE_MIME, 10, "stl") === null).toBe(
      false,
    );
    expect(fileUploadConstraintError(constraints, OPAQUE_FILE_MIME, 101, "glb") === null).toBe(
      false,
    );
    expect(fileUploadConstraintError(constraints, OPAQUE_FILE_MIME, 10) === null).toBe(false);
    expect(dataFileConstraints(field, true).customExtensions).toBe(undefined);
    expect(ficheResourceExtension(OPAQUE_FILE_MIME, "glb")).toBe("opaque-glb");
    expect(ficheResourceForField(key, org, "image")).toBeNull();
    expect(ficheResourceForField(key, id, "file")).toBeNull();
    expect(ficheResourceKeyInfo(key)?.customExtension).toBe("glb");
    expect(ficheResourceKeyInfo(key.replace("opaque-glb", "opaque-pdf"))).toBeNull();
  });
  it("contrôle le rattachement à la fiche à partir du registre et de la clé tenant", async () => {
    const read = async () => ({ mime: OPAQUE_FILE_MIME, sizeBytes: 10 });
    await validateDataResources(definition, { modele: key }, org, read);
    await expect(
      validateDataResources(definition, { modele: key.replace("glb", "stl") }, org, read),
    ).rejects.toThrow(/Format/);
    await expect(validateDataResources(definition, { modele: key }, id, read)).rejects.toThrow(
      /invalide/,
    );
    await expect(
      validateDataResources(definition, { modele: key }, org, async () => null),
    ).rejects.toThrow(/introuvable/);
  });
  it("conserve une extension signée par URL, y compris dans une liste mixte", () => {
    const model = { key: "maison", label: "Maison", fields: [field] } as FicheCollecte;
    const fiche: Fiche = {
      id,
      organizationId: org,
      conversationId: null,
      prospectId: null,
      createdBy: null,
      archivee: false,
      createdAt: new Date(0).toISOString(),
      data: { modele: [key, "https://example.com/model.stl"] },
    };
    const source = projectConversationSource(fiche, model, linkId);
    const parsed = parseConversationSources([source]);
    const values = parsed[0]?.fields[0]?.value as string[];
    expect(parseStoredSourceResource(values[0] ?? "")?.extension).toBe("glb");
    expect(conversationSourceContext(source, ["modele"])).toContain(
      "extension déclarée .glb (non attestée)",
    );
    const result = conversationSourcePayload([conversationSourcesBlock(parsed)], org);
    const urls = result.sources?.[0]?.fields[0]?.value as string[];
    const url = new URL(urls[0] ?? "", "https://onir.invalid");
    const params = url.searchParams;
    const access = {
      organizationId: org,
      linkId,
      sourceId: id,
      modelKey: "maison",
      fieldKey: "modele",
      digest: params.get("digest") ?? "",
      locator: "modele",
      extension: "glb",
    };
    expect(params.get("extension")).toBe("glb");
    expect(verifySourceResourceAccess(access, params.get("t") ?? "")).toBe(true);
    expect(verifySourceResourceAccess({ ...access, extension: "stl" }, params.get("t") ?? "")).toBe(
      false,
    );
    expect(urls[1]).toBe("https://example.com/model.stl");
    expect(JSON.stringify(result).includes(key)).toBe(false);
  });
  it("préserve les octets sur disque et le transport sûr sans interdire un fetch", async () => {
    const directory = await mkdtemp(join(tmpdir(), "opaque-fiche-"));
    try {
      const storage = diskMediaStorage(directory);
      const data = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0, 0, 0, 0]);
      const stored = await storage.save({
        data,
        contentType: OPAQUE_FILE_MIME,
        namespace: "fiche-resource",
        organizationId: org,
        customExtension: "glb",
      });
      expect(stored.endsWith(".opaque-glb")).toBe(true);
      expect(await storage.read(stored)).toBeNull();
      const registry = { find: async () => ({ mime: OPAQUE_FILE_MIME, sizeBytes: data.length }) };
      const file = await readFicheResource({ storage, registry }, org, stored);
      if (file === null) throw new Error("Fichier introuvable");
      expect(file.customExtension).toBe("glb");
      const response = ficheResourceResponse(file, null, true);
      expect(response.headers.get("content-type")).toBe(OPAQUE_FILE_MIME);
      expect(response.headers.get("content-disposition")).toBe(
        'attachment; filename="document.glb"',
      );
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("access-control-allow-credentials")).toBeNull();
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(data);
      expect(
        ficheResourceResponse(file, null).headers.get("access-control-allow-origin"),
      ).toBeNull();
      expect(await readFicheResource({ storage, registry }, id, stored)).toBeNull();
      expect(
        await readFicheResource(
          { storage, registry: { find: async () => ({ mime: OPAQUE_FILE_MIME, sizeBytes: 1 }) } },
          org,
          stored,
        ),
      ).toBeNull();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
