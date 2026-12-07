import { expect, test } from "@playwright/test";

test.describe("Race selector, footer credits, elections index, and constituency page", () => {
  test("(e) race selector switches office across President, Governor, Senate, and House of Reps", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toContainText("2027 Presidential Election Results (Demo)");

    const officeGroup = page.getByRole("group", { name: "Office" });

    await officeGroup.getByRole("button", { name: "Governor" }).click();
    await expect(page).toHaveURL(/\/2027\/governorship/);
    await expect(page.locator("h1")).toContainText("2027 Governorship Election Results (Demo)");

    await officeGroup.getByRole("button", { name: "Senate" }).click();
    await expect(page).toHaveURL(/\/2027\/senate/);
    await expect(page.locator("h1")).toContainText("2027 Senate Election Results (Demo)");

    await officeGroup.getByRole("button", { name: "House of Reps" }).click();
    await expect(page).toHaveURL(/\/2027\/house_of_reps/);
    await expect(page.locator("h1")).toContainText(
      "2027 House of Representatives Results (Demo)"
    );
  });

  test("(f) footer renders exact credit text and link to https://innovatech-ng.com", async ({
    page,
  }) => {
    for (const route of ["/", "/about"]) {
      await page.goto(route);
      const creditLink = page.locator('footer a[href="https://innovatech-ng.com"]');
      await expect(creditLink).toBeVisible();
      await expect(creditLink).toHaveText("Crafted and Designed by InnovaTech");
      await expect(creditLink).toHaveAttribute("target", "_blank");
      const rel = await creditLink.getAttribute("rel");
      expect(rel).toContain("noopener");
    }
  });

  test("(g) /elections index and a constituency page load cleanly", async ({ page }) => {
    await page.goto("/elections");
    await expect(page.locator("h1")).toContainText("Nigerian Elections Index (Demo)");
    await expect(page.locator('section[aria-label="2027 elections"]')).toBeVisible();
    await expect(page.locator('section[aria-label="2023 elections"]')).toBeVisible();

    // Navigate to Kano Senate chamber page and open a Senatorial District constituency page
    await page.goto("/2027/senate/state/kano");
    await expect(page.locator("h1")).toContainText("Kano");

    const districtLink = page
      .locator('a[href*="/2027/senate/state/kano/district/"]')
      .first();
    await expect(districtLink).toBeVisible({ timeout: 15_000 });
    await districtLink.click();

    await expect(page).toHaveURL(/\/2027\/senate\/state\/kano\/district\//);
    await expect(page.locator("h1")).toContainText(/Kano/i);
    await expect(page.getByTestId("constituency-source-note")).toBeVisible();
    await expect(page.getByTestId("map-stage")).toBeVisible({ timeout: 20_000 });
  });
});
