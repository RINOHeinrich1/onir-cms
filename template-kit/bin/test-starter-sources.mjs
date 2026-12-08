#!/usr/bin/env node
// DOM de la page et du widget, sans réseau, API, base de données ou secrets.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { findChrome, kitRoot, launchChromium, loadPlaywright } from "./lib/browser.mjs";

const chrome = findChrome();
const playwright = loadPlaywright();
if (!chrome || !playwright) throw new Error("Chromium et playwright-core sont requis");
const fixture = join(kitRoot, "template/tests/sources-browser.html");
function dataModule(path) {
  const js = readFileSync(path, "utf8").replace(/from\s+"(\.\/[^"\n]+)"/g,
    (_, relative) => `from "${dataModule(join(dirname(path), relative))}"`);
  return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
}
const html = readFileSync(fixture, "utf8").replace(/import "(\.\.\/src\/[^"\n]+)";/g,
  (_, relative) => `import "${dataModule(join(dirname(fixture), relative))}";`);
const browser = await launchChromium(playwright, chrome);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent(html);
  await page.waitForFunction(() => document.body.dataset.result === "ok", null, { timeout: 10_000 });
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("Starter page + widget : DOM OK (pending, completed, empty, historique, sources typées)");
} finally {
  await browser.close();
}
