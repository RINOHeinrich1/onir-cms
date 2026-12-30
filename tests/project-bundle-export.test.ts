import { describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import { ForbiddenError, NotFoundError, ValidationError } from "@/application/errors";
import {
  exportProjectBundle,
  parseProjectBundleExportOptions,
} from "@/application/use-cases/project-bundle/export-project-bundle";

const admin: Actor = {
  id: "u1",
  organizationId: "o1",
  role: "admin",
  isSuperAdmin: false,
};
const reader: Actor = { ...admin, role: "lecteur" };

describe("export projet portable — garde-fous", () => {
  it("exige la reconnaissance du contenu sensible et refuse l'export des records par défaut", () => {
    expect(parseProjectBundleExportOptions({ acknowledgeSensitiveContent: true })).toEqual({
      acknowledgeSensitiveContent: true,
      includeRecords: false,
      includeAssets: false,
      includeRecordAssets: false,
      includeTemplatePackages: false,
      includeAiPreference: true,
      includeWebhooks: true,
      transport: "json",
      selections: [],
    });
    expect(
      parseProjectBundleExportOptions({
        acknowledgeSensitiveContent: true,
        includeRecords: true,
      }),
    ).toMatchObject({ acknowledgeSensitiveContent: true, includeRecords: true });
    expect(() => parseProjectBundleExportOptions({})).toThrow(ValidationError);
    expect(() =>
      parseProjectBundleExportOptions({
        acknowledgeSensitiveContent: true,
        includeRecordAssets: true,
      }),
    ).toThrow(ValidationError);
    expect(() =>
      parseProjectBundleExportOptions({
        acknowledgeSensitiveContent: true,
        includeTemplatePackages: true,
      }),
    ).toThrow(ValidationError);
  });

  it("refuse un lecteur avant toute lecture native et ne transmet pas d'identifiant invalide", async () => {
    const read = vi.fn();
    await expect(
      exportProjectBundle(read, reader, "00000000-0000-4000-8000-000000000001", {
        acknowledgeSensitiveContent: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(read).not.toHaveBeenCalled();
    await expect(
      exportProjectBundle(read, admin, "not-a-uuid", { acknowledgeSensitiveContent: true }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(read).not.toHaveBeenCalled();
  });
});
