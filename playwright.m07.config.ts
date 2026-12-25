import { defineConfig } from "@playwright/test";
import { localOrigins, localQualification, localTarget } from "./scripts/lib/m07-local-target";

const local = localQualification ? localTarget() : null;
const origin = local ? localOrigins[0] : "https://preprod-cms.onirtech.com";
if (
  !local &&
  (process.env.M07_PREPROD_CONFIRM !== "onir-preprod-5436-only" ||
    process.env.M07_BASE_URL !== origin)
)
  throw new Error("M07: explicit preprod confirmation required");
if (!local && (!process.env.M07_BASIC_USER || !process.env.M07_BASIC_PASSWORD))
  throw new Error("M07: authorized Basic Auth required");
export default defineConfig({
  testDir: "./tests/m07",
  testMatch: "m07-preprod.spec.ts",
  workers: 1,
  retries: 0,
  timeout: local ? 420_000 : 240_000,
  expect: { timeout: 20_000 },
  reporter: [
    ["list"],
    ["json", { outputFile: process.env.M07_REPORT_FILE ?? "/tmp/onir-m07-report.json" }],
  ],
  outputDir: local ? local.work + "/playwright-output" : "/tmp/onir-m07-playwright-output",
  use: {
    baseURL: origin,
    browserName: "chromium",
    viewport: { width: 1440, height: 960 },
    ...(!local
      ? {
          httpCredentials: {
            username: process.env.M07_BASIC_USER!,
            password: process.env.M07_BASIC_PASSWORD!,
            origin,
          },
        }
      : {}),
    trace: "off",
    screenshot: "off",
    video: "off",
    ...(process.env.M07_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.M07_CHROMIUM_PATH } }
      : {}),
  },
});
