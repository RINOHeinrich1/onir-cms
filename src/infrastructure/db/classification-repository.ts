import type { Pool } from "pg";
import type {
  ClassificationRepository,
  CreateClassificationClassInput,
} from "@/application/ports/classification-repository";
import {
  type ClassificationClass,
  type ClassificationMethod,
  normalizeClassificationAliases,
  normalizeClassificationLabel,
  validateClassificationLabel,
} from "@/domain/classification/classification";
import { setFicheAccess } from "@/infrastructure/db/fiche-access-context";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

type ClassRow = {
  id: string;
  organization_id: string;
  canonical_key: string;
  label: string;
  aliases: unknown;
  description: string;
  status: string;
  merged_into_id: string | null;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
};

function toClass(row: ClassRow): ClassificationClass {
  return {
    id: row.id,
    organizationId: row.organization_id,
    canonicalKey: row.canonical_key,
    label: row.label,
    aliases: Array.isArray(row.aliases)
      ? row.aliases.filter((entry): entry is string => typeof entry === "string")
      : [],
    description: row.description,
    status: row.status as ClassificationClass["status"],
    mergedIntoId: row.merged_into_id,
    version: row.version,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

const COLUMNS =
  "id, organization_id, canonical_key, label, aliases, description, status, merged_into_id, version, created_at, updated_at";

export function pgClassificationRepository(pool: Pool): ClassificationRepository {
  return {
    async list(organizationId) {
      const { rows } = await tenantQuery<ClassRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM classification_classes
          WHERE organization_id = $1 AND status = 'active'
          ORDER BY canonical_key ASC`,
        [organizationId],
      );
      return rows.map(toClass);
    },
    async findById(organizationId, id) {
      const { rows } = await tenantQuery<ClassRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM classification_classes
          WHERE organization_id = $1 AND id = $2 AND status = 'active'`,
        [organizationId, id],
      );
      return rows[0] ? toClass(rows[0]) : null;
    },
    async findByLabelOrAlias(organizationId, label) {
      const key = normalizeClassificationLabel(label);
      if (key === "") return null;
      const { rows } = await tenantQuery<ClassRow>(
        pool,
        organizationId,
        `SELECT ${COLUMNS} FROM classification_classes c
          WHERE c.organization_id = $1 AND c.status = 'active'
            AND (
              c.canonical_key = $2
              OR EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(c.aliases) alias
                 WHERE alias = $2
              )
            )
          ORDER BY (c.canonical_key = $2) DESC, c.created_at ASC
          LIMIT 1`,
        [organizationId, key],
      );
      return rows[0] ? toClass(rows[0]) : null;
    },
    async create(organizationId, input: CreateClassificationClassInput) {
      const label = validateClassificationLabel(input.label);
      if (label === null) throw new Error("Libellé de classe invalide");
      const canonicalKey = normalizeClassificationLabel(label);
      if (canonicalKey === "") throw new Error("Libellé de classe invalide");
      const aliases = normalizeClassificationAliases([label, ...(input.aliases ?? [])]);
      const { rows } = await tenantQuery<ClassRow>(
        pool,
        organizationId,
        `INSERT INTO classification_classes
           (organization_id, canonical_key, label, aliases, description, status)
         VALUES ($1, $2, $3, $4::jsonb, $5, 'active')
         ON CONFLICT (organization_id, canonical_key) DO UPDATE
           SET updated_at = classification_classes.updated_at
         RETURNING ${COLUMNS}`,
        [
          organizationId,
          canonicalKey,
          label,
          JSON.stringify(aliases),
          (input.description ?? "").trim().slice(0, 4000),
        ],
      );
      const row = rows[0];
      if (!row) throw new Error("Création de classe impossible");
      return toClass(row);
    },
    async assignToFiche(
      organizationId,
      ficheId,
      classId,
      method: ClassificationMethod,
      options = {},
    ) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
        await setFicheAccess(client, organizationId);
        const current = await client.query<{ classe_id: string | null }>(
          "SELECT classe_id FROM fiches WHERE organization_id = $1 AND id = $2 FOR UPDATE",
          [organizationId, ficheId],
        );
        if (current.rowCount !== 1) {
          await client.query("ROLLBACK");
          return;
        }
        const fiche = current.rows[0];
        const owned = await client.query<{ id: string }>(
          "SELECT id FROM classification_classes WHERE organization_id = $1 AND id = $2 AND status = 'active'",
          [organizationId, classId],
        );
        if (owned.rowCount !== 1) {
          await client.query("ROLLBACK");
          throw new Error("Classe introuvable");
        }
        await client.query(
          "UPDATE fiches SET classe_id = $3 WHERE organization_id = $1 AND id = $2",
          [organizationId, ficheId, classId],
        );
        await client.query(
          `INSERT INTO fiche_classification_audit
             (organization_id, fiche_id, old_class_id, new_class_id, method, confidence, fiche_revision)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            organizationId,
            ficheId,
            fiche?.classe_id ?? options.oldClassId ?? null,
            classId,
            method,
            options.confidence ?? null,
            options.ficheRevision ?? null,
          ],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
