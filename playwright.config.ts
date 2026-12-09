import { defineConfig } from "@playwright/test";
const previewUrl =
  "http://127.0.0.1:" + (process.env.POSNIC_PREVIEW_PORT || "8082");
export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    baseURL: previewUrl,
    viewport: { width: 390, height: 844 },
  },
  webServer: {
    command: "node scripts/serve-preview.mjs",
    url: previewUrl,
    reuseExistingServer: !process.env.POSNIC_PREVIEW_PORT,
  },
  reporter: "list",
});
