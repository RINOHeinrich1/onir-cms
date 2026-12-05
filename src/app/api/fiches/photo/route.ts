import { NextResponse } from "next/server";
import { assertFicheUploadConstraints } from "@/app/api/_lib/fiche-upload-constraints";
import { PHOTO_MAX_BYTES, PHOTO_MIME_TYPES } from "@/domain/entities/media";
import { hasFicheResourceSignature } from "@/domain/fiche-resource";
import { getPool } from "@/infrastructure/db/pool";
import { pgStorageQuotaRepository } from "@/infrastructure/db/storage-quota-repository";
import { mediaStorage } from "@/infrastructure/storage";
import { errorResponse } from "../../_lib/errors";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";

/** POST /api/fiches/photo — stocke une photo pour une fiche de données. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:write");
    const organizationId = actor.organizationId;
    if (organizationId === null) {
      return NextResponse.json({ error: "Organisation manquante" }, { status: 403 });
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }
    const fichier = form.get("fichier");
    if (!(fichier instanceof File)) {
      return NextResponse.json({ error: "Fichier manquant" }, { status: 400 });
    }
    if (!(PHOTO_MIME_TYPES as readonly string[]).includes(fichier.type)) {
      return NextResponse.json(
        { error: "Format d’image non pris en charge (PNG, JPEG, WebP, GIF, AVIF)" },
        { status: 400 },
      );
    }
    const data = Buffer.from(await fichier.arrayBuffer());
    if (data.byteLength === 0) {
      return NextResponse.json({ error: "Fichier vide" }, { status: 400 });
    }
    if (data.byteLength > PHOTO_MAX_BYTES) {
      return NextResponse.json(
        {
          error: `Fichier trop volumineux (${Math.round(PHOTO_MAX_BYTES / 1024 / 1024)} Mo maximum)`,
        },
        { status: 400 },
      );
    }
    if (!hasFicheResourceSignature(data, fichier.type)) {
      return NextResponse.json(
        { error: "Le contenu ne correspond pas au format image déclaré" },
        { status: 400 },
      );
    }
    const pool = getPool();
    await assertFicheUploadConstraints(pool, organizationId, form, fichier.type, data.byteLength);
    await pgStorageQuotaRepository(pool).assertCanStore(organizationId, data.byteLength);
    const key = await mediaStorage(organizationId).save({
      data,
      contentType: fichier.type,
      organizationId,
    });
    return NextResponse.json(
      { key, url: `/api/fiches/photo?key=${encodeURIComponent(key)}` },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** GET /api/fiches/photo?key=… — sert une photo d'une fiche de l'organisation. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const actor = await requireRole(request, "project:read");
    const organizationId = actor.organizationId;
    if (organizationId === null) {
      return NextResponse.json({ error: "Organisation manquante" }, { status: 403 });
    }
    const key = new URL(request.url).searchParams.get("key") ?? "";
    const scoped =
      key.startsWith(`orgs/${organizationId}/`) || /^[0-9a-f-]{36}\.[a-z0-9]+$/.test(key);
    if (!scoped) {
      return NextResponse.json({ error: "Clé de fichier invalide" }, { status: 400 });
    }
    const file = await mediaStorage(organizationId).read(key);
    if (file === null) {
      return NextResponse.json({ error: "Fichier introuvable" }, { status: 404 });
    }
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        "Content-Type": file.contentType,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
