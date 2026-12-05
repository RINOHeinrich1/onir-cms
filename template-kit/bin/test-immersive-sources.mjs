#!/usr/bin/env node
import { join } from "node:path";
import { findChrome, kitRoot, launchChromium, loadPlaywright, startHarness } from "./lib/browser.mjs";
const chrome = findChrome();
const playwright = loadPlaywright();
if (!chrome || !playwright) throw new Error("Chromium et playwright-core requis pour la validation navigateur Immersive");
const port = Number(process.env.ONIR_TEST_PORT ?? 4697);
const harness = await startHarness({ dir: join(kitRoot, "template-immersive"), port });
let browser;
try {
  browser = await launchChromium(playwright, chrome);
  const page = await browser.newPage({ viewport: { width: 1000, height: 850 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/template/tests/browser-board.html`);
  await page.waitForFunction(() => document.querySelector("#result")?.textContent !== "running");
  const result = await page.locator("#result").textContent();
  if (result !== "PASS" || errors.length) throw new Error(`${result}\n${errors.join("\n")}`);
  console.log("✓ Immersive : tableau, sources, enrichissement et historique (DOM navigateur, sans backend réel)");
} finally {
  await browser?.close();
  harness.kill();
}
