import { PROJECT_BUNDLE_SCHEMA_V1 } from "@/domain/project-bundle/schema-v1";

/** Public static contract; no tenant data, runtime configuration or native IDs. */
export function GET(): Response {
  return new Response(JSON.stringify(PROJECT_BUNDLE_SCHEMA_V1), {
    headers: {
      "Content-Type": "application/schema+json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
