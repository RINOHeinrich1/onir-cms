import { ValidationError } from "@/application/errors";
import { BUNDLE_LIMITS } from "@/application/use-cases/chatbot-bundle/validate-bundle";

/** Bounded raw JSON text: never accept a client-provided preview, hash or actor. */
export async function readProjectBundleBody(request: Request): Promise<string> {
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    throw new ValidationError("Content-Type application/json requis");
  if (!request.body) throw new ValidationError("Bundle JSON requis");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  const chunks: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > BUNDLE_LIMITS.bytes) {
        await reader.cancel();
        throw new ValidationError("Bundle trop volumineux");
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } catch {
    throw new ValidationError("Bundle invalide ou trop volumineux");
  } finally {
    reader.releaseLock();
  }
}
