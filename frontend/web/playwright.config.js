import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  use: { baseURL: "http://127.0.0.1:15173", headless: true },
  webServer: [
    {
      command: "node ../../backend/scripts/browser-test-server.js",
      url: "http://127.0.0.1:18080/health",
      reuseExistingServer: false,
      timeout: 60000,
    },
    {
      command:
        "VITE_API_BASE_URL=http://127.0.0.1:18080 npm run dev -- --host 127.0.0.1 --port 15173 --strictPort",
      url: "http://127.0.0.1:15173",
      reuseExistingServer: false,
    },
  ],
});
