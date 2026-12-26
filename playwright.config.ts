import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  use: { channel: process.env.PW_CHANNEL, baseURL: "http://localhost:5174" },
});
