import { NextResponse } from "next/server";
import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";
import { readFicheResource } from "@/application/use-cases/fiches/resources/read-fiche-resource";
import {
  FICHE_RESOURCE_MAX_BYTES,
  ficheResourceExtension,
  ficheResourceKeyInfo,
  hasFicheResourceSignature,
} from "@/domain/fiche-resource";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgStorageQuotaRepository } from "@/infrastructure/db/storage-quota-repository";
import { mediaStorage } from "@/infrastructure/storage";
import { errorResponse } from "../../_lib/errors";
import { requireRole } from "../../_lib/require-user";

export const dynamic = "force-dynamic";
const notFound = () =>
  new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

/** Import authentifié d'une ressource de fiche, distinct d'une pièce jointe visiteur. */
export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireRole(request, "project:write");
    const org = actor.organizationId;
    if (org === null) return new Response(null, { status: 403 });
    const contentLength = Number(request.headers.get("content-length"));
    if (contentLength > FICHE_RESOURCE_MAX_BYTES + 64 * 1024)
      return NextResponse.json({ error: "Requête trop volumineuse" }, { status: 413 });
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }
    const file = form.get("fichier");
    if (!(file instanceof File) || file.size === 0 || file.size > FICHE_RESOURCE_MAX_BYTES)
      return NextResponse.json(
        { error: "Fichier manquant, vide ou supérieur à 10 Mio" },
        { status: 400 },
      );
    if (ficheResourceExtension(file.type) === undefined)
      return NextResponse.json(
        { error: "Format de ressource non pris en charge" },
        { status: 400 },
      );
    const data = Buffer.from(await file.arrayBuffer());
    if (!hasFicheResourceSignature(data, file.type))
      return NextResponse.json(
        { error: "Le contenu ne correspond pas au format déclaré" },
        { status: 400 },
      );
    const pool = getPool();
    await pgStorageQuotaRepository(pool).assertCanStore(org, data.byteLength);
    const storage = mediaStorage(org);
    const key = await storage.save({
      data,
      contentType: file.type,
      organizationId: org,
      namespace: "fiche-resource",
    });
    try {
      await pgFicheResourceRepository(pool).register(org, key, file.type, data.byteLength);
    } catch (error) {
      await storage.remove(key, "fiche-resource").catch(() => undefined);
      throw error;
    }
    return NextResponse.json(
      {
        key,
        url: `/api/fiches/resource?key=${encodeURIComponent(key)}`,
        mime: file.type,
        sizeBytes: data.byteLength,
      },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Lecture dashboard uniquement ; la restitution publique passe par source-resource. */
export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireRole(request, "project:read");
    const org = actor.organizationId;
    if (org === null) return new Response(null, { status: 403 });
    const key = new URL(request.url).searchParams.get("key") ?? "";
    const info = ficheResourceKeyInfo(key);
    if (info === null || info.legacy || info.organizationId !== org) return notFound();
    const file = await readFicheResource(
      { storage: mediaStorage(org), registry: pgFicheResourceRepository(getPool()) },
      org,
      key,
    );
    if (file === null) return notFound();
    return ficheResourceResponse(file, request.headers.get("range"));
  } catch (error) {
    return errorResponse(error);
  }
}
