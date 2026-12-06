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

test.describe("Admin verification workflow", () => {
  test("(d) logs in, verifies a pending Unofficial update, and public page reflects Verified", async ({
    page,
  }) => {
    const fixture = loadFixture();
    const adminUser = process.env.E2E_ADMIN_USERNAME;
    const adminPass = process.env.E2E_ADMIN_PASSWORD;
    expect(adminUser).toBeTruthy();
    expect(adminPass).toBeTruthy();

    const wardPath = `/2027/presidential/state/${fixture.stateSlug}/lga/${fixture.lgaSlug}/ward/${fixture.wardSlug}`;

    // 1. Confirm public ward page initially shows the target PU as Unofficial
    await page.goto(wardPath);
    const puTable = page.locator('section[aria-label="Polling units in ward"]');
    await expect(puTable).toBeVisible({ timeout: 20_000 });
    const puRow = puTable.locator("tbody tr", { hasText: fixture.puCode });
    await expect(puRow).toBeVisible();
    await expect(puRow).toContainText("Unofficial");

    // 2. Log into /admin/review using fixture credentials from env
    await page.goto("/admin/review");
    await page.fill("#admin-username-input", adminUser!);
    await page.fill("#admin-password-input", adminPass!);
    await page.click('button[type="submit"]');

    const queueSection = page.locator('section[aria-label="Ingested datapoints queue"]');
    await expect(queueSection).toBeVisible({ timeout: 15_000 });

    // Filter to Unofficial pending updates and locate the fixture datapoint
    await page.getByRole("button", { name: "unofficial", exact: true }).click();
    const dpRow = queueSection.locator("tbody tr", {
      hasText: `#${fixture.datapointId}`,
    });
    await expect(dpRow).toBeVisible({ timeout: 10_000 });
    await expect(dpRow).toContainText("Unofficial");

    // 3. Approve (Verify) the pending update
    await dpRow.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page.getByRole("status")).toContainText(
      `Verified datapoint #${fixture.datapointId}`,
      { timeout: 10_000 }
    );

    // 4. Return to the public ward page and confirm it now displays Verified
    await page.goto(wardPath);
    const refreshedPuTable = page.locator('section[aria-label="Polling units in ward"]');
    await expect(refreshedPuTable).toBeVisible({ timeout: 20_000 });
    const updatedPuRow = refreshedPuTable.locator("tbody tr", { hasText: fixture.puCode });
    await expect(updatedPuRow).toContainText("Verified", { timeout: 10_000 });
    await expect(updatedPuRow).not.toContainText("Unofficial");
  });
});
