import { ValidationError } from "@/application/errors";

/** Small JSON requests, with a bound even when Content-Length is absent. */
export async function readCatalogBody(request: Request): Promise<unknown> {
  const maxBytes = 32 * 1024;
  // No form/simple cross-origin request may publish a descriptor.
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    throw new ValidationError("Content-Type application/json requis");
  if (request.body === null) throw new ValidationError("Corps catalogue requis");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ValidationError("Corps catalogue trop volumineux");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch {
    throw new ValidationError("Corps catalogue invalide ou trop volumineux");
  } finally {
    reader.releaseLock();
  }
}
