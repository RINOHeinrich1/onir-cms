import { type ProgressEvent, progressLabels } from "@/domain/project-creation-progress";

// One POST, one result. Never resend an interrupted operation.
export async function readProjectStream(
  response: Response,
  onTrace: (e: ProgressEvent) => void,
): Promise<Response> {
  if (!response.headers.get("content-type")?.startsWith("text/event-stream")) return response;
  if (!response.body) throw Error("Flux absent");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let seq = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw Error("Résultat absent");
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        const lines = buffer.slice(0, end).split("\n");
        buffer = buffer.slice(end + 2);
        end = buffer.indexOf("\n\n");
        const event = lines
          .find((line) => line.startsWith("event:"))
          ?.slice(6)
          .trim();
        if (!event) continue;
        const data = JSON.parse(
          lines
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5))
            .join("\n"),
        );
        if (event === "trace") {
          if (data.seq !== ++seq || !Object.hasOwn(progressLabels, data.stage))
            throw Error("Étape inattendue");
          onTrace(data);
        } else if (event === "result") {
          if (
            !Number.isInteger(data.status) ||
            data.status < 200 ||
            data.status > 599 ||
            !data.body
          )
            throw Error("Résultat invalide");
          return Response.json(data.body, { status: data.status });
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
