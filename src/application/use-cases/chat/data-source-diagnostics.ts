export type DataSourceTrace = {
  organizationId: string;
  linkId: string;
  configId: string;
  conversationId?: string;
  modelKey?: string;
  stage: string;
  status: "ok" | "empty" | "failed" | "skipped";
  code?: string;
  count?: number;
  strategy?: string;
};

export function safeSourceErrorCode(error: unknown): string {
  if (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[0-9A-Z]{5}$/.test(error.code)
  )
    return error.code;
  return "source_failed";
}

/** Pas de question, de contenu de fiche, de prompt ou de message SQL dans les traces. */
export function traceDataSource(trace: DataSourceTrace): void {
  if (trace.status === "failed") console.error("[dataSources]", trace);
  else if (process.env.ONIR_DATA_SOURCE_TRACE === "1") console.info("[dataSources]", trace);
}

export const DEGRADED_DATA_SOURCE_CONTEXT =
  "Certaines sources de données sont temporairement indisponibles. Ne conclus pas que leurs informations n'existent pas ; signale cette indisponibilité si elle empêche de répondre. Utilise seulement les données effectivement disponibles.";
