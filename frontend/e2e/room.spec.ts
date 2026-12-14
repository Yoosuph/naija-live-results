import crypto from "node:crypto";
import fs from "node:fs";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

interface RoomFixture {
  agentPhone: string;
  roomAgentPhone: string;
  agentPin: string;
  deskUsername: string;
  deskPassword: string;
  principalUsername: string;
  principalPassword: string;
}

const CHECKED_IN_COLOUR = "#9DC3E6";

function loadFixture(): RoomFixture {
  const fixturePath = process.env.E2E_FIXTURE_FILE;
  if (!fixturePath || !fs.existsSync(fixturePath)) {
    throw new Error(`Missing E2E fixture file at ${fixturePath ?? "(unset)"}`);
  }
  return JSON.parse(fs.readFileSync(fixturePath, "utf-8")) as RoomFixture;
}

function apiUrl(path: string): string {
  const base = process.env.E2E_API_URL;
  if (!base) throw new Error("E2E_API_URL is not set");
  return `${base}${path}`;
}

/** The agent sends a report straight to the API, as the agent app would once online. */
async function agentSends(
  request: APIRequestContext,
  fixture: RoomFixture,
  type: "checkin" | "incident",
  payload: Record<string, unknown> = {},
): Promise<void> {
  const login = await request.post(apiUrl("/api/agent/login"), {
    data: { phone: fixture.roomAgentPhone, pin: fixture.agentPin, device_id: "e2e-room-device" },
  });
  expect(login.status(), await login.text()).toBe(200);
  const { access_token: token } = (await login.json()) as { access_token: string };
  const res = await request.post(apiUrl("/api/agent/reports"), {
    headers: { Authorization: `Bearer ${token}`, "X-Device-ID": "e2e-room-device" },
    data: { uuid: crypto.randomUUID(), type, device_time: new Date().toISOString(), payload },
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
}

async function signIn(page: Page, path: string, username: string, password: string) {
  await page.goto(path);
  await page.locator("#admin-username-input").fill(username);
  await page.locator("#admin-password-input").fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
}

test.describe("Situation room", () => {
  test("desk sees an agent check-in appear on the map and in the feed", async ({ page, request }) => {
    const fixture = loadFixture();
    await signIn(page, "/room", fixture.deskUsername, fixture.deskPassword);
    await expect(page.getByText("PDP agent reports — unofficial").first()).toBeVisible();

    await agentSends(request, fixture, "checkin");

    const feed = page.getByRole("list", { name: "Live updates" });
    await expect(feed.getByText("Abaya Pri. Sch").first()).toBeVisible({ timeout: 20_000 });
    // Dots are off at state level so LGA borders stay clear.
    await page.getByRole("checkbox", { name: "Show polling units" }).check();
    await expect(page.locator(`path[data-dot-colour="${CHECKED_IN_COLOUR}"]`).first()).toBeAttached({
      timeout: 20_000,
    });

    // Clicking an LGA isolates it and draws its wards.
    const map = page.getByRole("group", { name: /Jigawa map/ });
    await map.getByRole("button", { name: /^Dutse/ }).click();
    await expect(map.getByRole("button", { name: /^Abaya ward/ })).toBeAttached({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Back to Jigawa" })).toBeVisible();
  });

  test("principal view shows tracker and no phone numbers", async ({ page }) => {
    const fixture = loadFixture();
    await signIn(page, "/principal", fixture.principalUsername, fixture.principalPassword);
    const tracker = page.getByRole("region", { name: "25% in two-thirds of LGAs" });
    await expect(tracker).toBeVisible({ timeout: 20_000 });
    await expect(tracker).toContainText("needs 18");
    await expect(page.getByText("PDP agent reports — unofficial").first()).toBeVisible();

    const text = await page.locator("body").innerText();
    expect(text).not.toContain(fixture.agentPhone);
    expect(text).not.toContain(fixture.roomAgentPhone);
    expect(text).not.toMatch(/\+234\d{6,}/);
    await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
    await expect(page.locator('a[href^="/room/units"]')).toHaveCount(0);
  });

  test("critical incident raises the banner", async ({ page, request }) => {
    const fixture = loadFixture();
    await signIn(page, "/room", fixture.deskUsername, fixture.deskPassword);
    await expect(page.getByText("PDP agent reports — unofficial").first()).toBeVisible();

    await agentSends(request, fixture, "incident", {
      category: "violence",
      severity: "critical",
      description: "E2E: armed men at the unit",
      ongoing: true,
    });

    const banner = page.getByRole("region", { name: "Critical incidents" });
    await expect(banner).toBeVisible({ timeout: 20_000 });
    await expect(banner).toContainText(/critical incidents? needs? acknowledging/);
  });
});
