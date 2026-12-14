import schema from "@/domain/chatbot-bundle/schema-v1.json";

/** Public static contract; no tenant data or runtime configuration. */
export function GET(): Response {
  return new Response(JSON.stringify(schema), {
    headers: {
      "Content-Type": "application/schema+json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
