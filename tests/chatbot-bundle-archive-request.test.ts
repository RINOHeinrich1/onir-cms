import { describe, expect, it } from "vitest";
import { readArchiveRequest } from "@/infrastructure/chatbot-bundle/read-archive-request";

const headers = {
  "content-type": "application/octet-stream",
  "x-onir-bundle-archive": "1",
};
function frame(metadata: unknown, zip = Buffer.alloc(22, 7)) {
  const bytes = Buffer.from(JSON.stringify(metadata));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes, zip]);
}
function request(body: Buffer, extra: Record<string, string> = {}) {
  return new Request("https://onir.test/api/links/import/archive/preview", {
    method: "POST",
    headers: { ...headers, ...extra },
    body: new Uint8Array(body),
  });
}

describe("B06.B bounded archive envelope", () => {
  it("preserves metadata and raw ZIP bytes", async () => {
    const metadata = { dataOptions: { includeRecords: true } };
    const zip = Buffer.alloc(32, 123);
    const result = await readArchiveRequest(request(frame(metadata, zip)));
    expect(result.metadata).toEqual(metadata);
    expect(result.archive).toEqual(zip);
  });
  it("rejects untrusted origins and ordinary cross-origin form posts", async () => {
    for (const extra of [
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      { "x-onir-bundle-archive": "" },
    ])
      await expect(readArchiveRequest(request(frame({}), extra))).rejects.toMatchObject({
        status: 403,
      });
  });
  it("rejects malformed, truncated, oversized or duplicate manifest sources", async () => {
    for (const body of [
      Buffer.alloc(3),
      frame({ bundle: "{}" }),
      frame([]),
      frame({}, Buffer.alloc(21)),
    ])
      await expect(readArchiveRequest(request(body))).rejects.toMatchObject({ status: 400 });
    await expect(
      readArchiveRequest(request(frame({ value: "x".repeat(100) })), 32),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      readArchiveRequest(request(frame({}), { "content-length": "999999999" })),
    ).rejects.toMatchObject({ status: 413 });
    await expect(
      readArchiveRequest(request(frame({}), { "content-length": "1" })),
    ).rejects.toMatchObject({ status: 400 });
  });
});
