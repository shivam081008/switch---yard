import { defineConfig, devices } from "@playwright/test";

/*
 * End-to-end suite for Switchyard. The backend is started by Playwright
 * (see webServer below) and stopped again when the run finishes; pass
 * --no-web-server or set an existing server on port 8131 and it will be
 * reused instead. The rate limit is raised for the run because the
 * default (30 requests/minute) would 429 the suite itself.
 *
 * Run: npm run test:e2e   (from frontend/)
 * The Python interpreter can be overridden with SY_PYTHON.
 */
const PORT = 8131;
const PYTHON =
  process.env.SY_PYTHON || "/home/hatch/workspace/.sy-venv/bin/python";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  workers: 2,
  forbidOnly: true,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: {
    command: `SWITCHYARD_RATE_LIMIT_REQUESTS=1000 ${PYTHON} -m uvicorn backend.main:app --port ${PORT} --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: true,
    cwd: "..",
    timeout: 30_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
