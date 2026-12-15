import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const repoRoot = path.resolve(__dirname, "..");
const backendDir = path.resolve(repoRoot, "backend");
const venvPython = path.resolve(backendDir, ".venv", "bin", "python");
const pythonBin = process.env.E2E_PYTHON || (fs.existsSync(venvPython) ? venvPython : "python3");

const apiPort = process.env.E2E_API_PORT || "8100";
const webPort = process.env.E2E_WEB_PORT || "3100";
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webUrl = `http://127.0.0.1:${webPort}`;

// Generate per-run test credentials & secret via env when not supplied externally (no hardcoded secrets)
const adminUsername = process.env.E2E_ADMIN_USERNAME || "e2e-reviewer";
const adminPassword =
  process.env.E2E_ADMIN_PASSWORD || crypto.randomBytes(16).toString("hex");
// Six-digit PIN for the e2e field agent (random per run, never committed)
const agentPin = process.env.E2E_AGENT_PIN || String(crypto.randomInt(100_000, 1_000_000));
const testSecretKey =
  process.env.E2E_SECRET_KEY || crypto.randomBytes(24).toString("hex");

const e2eDbPath = path.resolve(backendDir, "data", "e2e_test.db");
const fixtureFile = path.resolve(__dirname, "test-results", "e2e-fixture.json");

process.env.E2E_ADMIN_USERNAME = adminUsername;
process.env.E2E_ADMIN_PASSWORD = adminPassword;
process.env.E2E_AGENT_PIN = agentPin;
process.env.E2E_FIXTURE_FILE = fixtureFile;
process.env.E2E_API_URL = apiUrl;

const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI
    ? [["html", { outputFolder: "playwright-report", open: "never" }], ["list"]]
    : [["list"]],
  use: {
    baseURL: webUrl,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    launchOptions: chromiumExecutable
      ? { executablePath: chromiumExecutable }
      : undefined,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: `"${pythonBin}" scripts/e2e_setup.py && "${pythonBin}" -m uvicorn app.main:app --host 127.0.0.1 --port ${apiPort}`,
      cwd: backendDir,
      url: `${apiUrl}/healthz`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        APP_ENV: "test",
        DATABASE_URL: `sqlite:///${e2eDbPath}`,
        REDIS_URL: "",
        SECRET_KEY: testSecretKey,
        CORS_ORIGINS: webUrl,
        RATE_LIMIT_ENABLED: "true",
        RATE_LIMIT_PUBLIC_PER_MINUTE: "1000",
        RATE_LIMIT_LOGIN_PER_MINUTE: "100",
        INGEST_ENABLED: "0",
        E2E_ADMIN_USERNAME: adminUsername,
        E2E_ADMIN_PASSWORD: adminPassword,
        E2E_AGENT_PIN: agentPin,
        E2E_FIXTURE_FILE: fixtureFile,
      },
    },
    {
      command: `npx next build && npx next start -H 127.0.0.1 -p ${webPort}`,
      cwd: __dirname,
      url: `${webUrl}/agent`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        ...process.env,
        NEXT_PUBLIC_API_URL: apiUrl,
        // Poll the room every 2 s so the room specs see agent reports quickly.
        NEXT_PUBLIC_ROOM_POLL_MS: "2000",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  ],
});
