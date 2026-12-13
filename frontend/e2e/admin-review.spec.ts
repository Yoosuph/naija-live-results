import fs from "node:fs";
import { expect, test } from "@playwright/test";

interface E2EFixture {
  raceId: number;
  stateSlug: string;
  lgaSlug: string;
  wardSlug: string;
  puCode: string;
  datapointId: number;
}

function loadFixture(): E2EFixture {
  const fixturePath = process.env.E2E_FIXTURE_FILE;
  if (!fixturePath || !fs.existsSync(fixturePath)) {
    throw new Error(`Missing E2E fixture file at ${fixturePath ?? "(unset)"}`);
  }
  return JSON.parse(fs.readFileSync(fixturePath, "utf-8")) as E2EFixture;
}

// The situation room has no public analytics tracker (spec: "Remove public analytics
// tracker"), so this test no longer waits for a pageview beacon; it still checks the
// admin dashboard renders.
test.describe("Auto-publish, admin dashboard, and data health override", () => {
  test("(d) shows auto-published Unofficial fixture, renders /admin, and applies Data health override", async ({
    page,
  }) => {
    const fixture = loadFixture();
    const adminUser = process.env.E2E_ADMIN_USERNAME;
    const adminPass = process.env.E2E_ADMIN_PASSWORD;
    expect(adminUser).toBeTruthy();
    expect(adminPass).toBeTruthy();

    const wardPath = `/2027/presidential/state/${fixture.stateSlug}/lga/${fixture.lgaSlug}/ward/${fixture.wardSlug}`;

    // 1. Confirm public ward page immediately shows the ingested fixture PU as Unofficial (no approval step)
    await page.goto(wardPath);

    const puTable = page.locator('section[aria-label="Polling units in ward"]');
    await expect(puTable).toBeVisible({ timeout: 20_000 });
    const puRow = puTable.locator("tbody tr", { hasText: fixture.puCode });
    await expect(puRow).toBeVisible();
    await expect(puRow).toContainText("Unofficial");

    // 2. Log into /admin (default admin screen = Analytics dashboard)
    await page.goto("/admin");
    await page.fill("#admin-username-input", adminUser!);
    await page.fill("#admin-password-input", adminPass!);
    await page.click('button[type="submit"]');

    await expect(page.getByTestId("live-visitors-line")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("analytics-total-pageviews")).toBeVisible();

    // Confirm API health and Ingestion health sections render
    await expect(page.locator('section[aria-label="API health"]')).toBeVisible();
    await expect(page.locator('section[aria-label="Ingestion health"]')).toBeVisible();

    // 3. Navigate to Data health tab (and verify /admin/review redirects there)
    await page.getByRole("link", { name: "Data health", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/data-health/);

    const queueSection = page.locator('section[aria-label="Ingested datapoints queue"]');
    await expect(queueSection).toBeVisible({ timeout: 15_000 });

    // 4. Override the fixture PU tally on Data health
    await page.fill("#override-state-input", fixture.stateSlug);
    await page.fill("#override-lga-input", fixture.lgaSlug);
    await page.fill("#override-ward-input", fixture.wardSlug);
    await page.fill("#override-pu-input", fixture.puCode);
    await page.fill("#override-apc-input", "1777");
    await page.fill("#override-pdp-input", "100");
    await page.fill("#override-lp-input", "100");
    await page.fill("#override-reason-input", "E2E certified EC8A override");
    await page.getByRole("button", { name: "Apply Override", exact: true }).click();

    await expect(page.getByRole("status")).toContainText("Override applied", {
      timeout: 10_000,
    });

    // Verify /admin/review redirects to /admin/data-health
    await page.goto("/admin/review");
    await expect(page).toHaveURL(/\/admin\/data-health/);

    // 5. Return to the public ward page and confirm it reflects the overridden tally (1,777 APC) & Verified
    await page.goto(wardPath);
    const refreshedPuTable = page.locator('section[aria-label="Polling units in ward"]');
    await expect(refreshedPuTable).toBeVisible({ timeout: 20_000 });
    const updatedPuRow = refreshedPuTable.locator("tbody tr", { hasText: fixture.puCode });
    await expect(updatedPuRow).toContainText("Verified", { timeout: 10_000 });
    await expect(updatedPuRow).toContainText("Admin Override", { timeout: 10_000 });
    await expect(updatedPuRow).not.toContainText("Unofficial");

    await updatedPuRow.click();
    const sidePanel = page.getByTestId("selected-pu-panel");
    await expect(sidePanel).toContainText("1,777", { timeout: 10_000 });
  });
});
