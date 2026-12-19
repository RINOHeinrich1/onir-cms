import type { Pool } from "pg";
import type { FieldDefaultRepository } from "@/application/ports/field-default-repository";
import { tenantQuery } from "@/infrastructure/db/tenant-transaction";

export function pgFieldDefaultRepository(pool: Pool): FieldDefaultRepository {
  return {
    async nextAutoIncrement(organizationId, ficheCollecteId, fieldName) {
      const { rows } = await tenantQuery<{ next_value: string }>(
        pool,
        organizationId,
        `INSERT INTO fiche_field_counters
           (organization_id, fiche_collecte_id, field_name, next_value)
         VALUES ($1, $2, $3, 1)
         ON CONFLICT (organization_id, fiche_collecte_id, field_name)
         DO UPDATE SET next_value = fiche_field_counters.next_value + 1, updated_at = now()
         RETURNING next_value`,
        [organizationId, ficheCollecteId, fieldName],
      );
      const value = rows[0]?.next_value;
      if (value === undefined) throw new Error("Compteur autoIncrement indisponible");
      return Number(value);
    },
    async recordAudit(input) {
      await tenantQuery(
        pool,
        input.organizationId,
        `INSERT INTO fiche_field_audit
           (organization_id, fiche_id, field_name, policy_kind, policy_value)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          input.organizationId,
          input.ficheId,
          input.fieldName,
          input.policyKind,
          JSON.stringify(input.policyValue ?? null),
        ],
      );
    },
  };
}
