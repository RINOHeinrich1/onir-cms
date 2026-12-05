import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";

// Serveur HTTP local utilisant le véritable adaptateur de réponse.
// Les binaires synthétiques (deux secondes, image unie) ne contiennent aucune donnée utilisateur.
// Ce test couvre Chromium/CSP/Range, pas les contrôles de session ni PostgreSQL.
let server: Server;
let base: string;
const fixtures = {
  mp4: readFileSync(join(process.cwd(), "tests/e2e/fixtures/resource-preview.mp4")),
  webm: readFileSync(join(process.cwd(), "tests/e2e/fixtures/resource-preview.webm")),
};

test.beforeAll(async () => {
  server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname === "/viewer") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end('<video controls muted preload="metadata" src="/mp4"></video>');
        return;
      }
      const format = url.pathname.slice(1);
      if (format !== "mp4" && format !== "webm") {
        response.writeHead(404).end();
        return;
      }
      const result = ficheResourceResponse(
        { data: fixtures[format], contentType: `video/${format}` },
        request.headers.range ?? null,
        true,
      );
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(Buffer.from(await result.arrayBuffer()));
    })().catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Adresse HTTP invalide");
  base = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  if (server === undefined) return;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

for (const format of ["mp4", "webm"]) {
  test(`le document média natif ${format} charge sa vidéo avec le CSP restrictif`, async ({
    page,
  }) => {
    await page.goto(`${base}/${format}`, { waitUntil: "domcontentloaded" });
    const video = page.locator("video");
    await expect(video).toHaveCount(1);
    await expect
      .poll(() => video.evaluate((element) => (element as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(1);
    expect(await video.evaluate((element) => (element as HTMLVideoElement).error)).toBeNull();
  });
}

test("le lecteur intégré charge et lit les octets et accepte une plage HTTP", async ({ page }) => {
  await page.goto(`${base}/viewer`);
  const video = page.locator("video");
  await expect
    .poll(() => video.evaluate((element) => (element as HTMLVideoElement).readyState))
    .toBeGreaterThanOrEqual(1);
  await video.evaluate(async (element) => {
    await (element as HTMLVideoElement).play();
  });
  await expect
    .poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime))
    .toBeGreaterThan(0);
  const partial = await page.request.get(`${base}/mp4`, { headers: { Range: "bytes=0-15" } });
  expect(partial.status()).toBe(206);
  expect(partial.headers()["content-range"]).toBe(`bytes 0-15/${fixtures.mp4.length}`);
  expect((await partial.body()).length).toBe(16);
});
