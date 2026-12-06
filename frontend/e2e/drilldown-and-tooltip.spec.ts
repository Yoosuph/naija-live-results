import { expect, test } from "@playwright/test";

test.describe("Choropleth drill-down, tooltip placement, and mobile tap flow", () => {
  test("(a) drills down from 37 states -> Kano 44 LGAs -> Bebeji ward map -> matched ward PU list", async ({
    page,
  }) => {
    await page.goto("/");

    const stage = page.getByTestId("map-stage");
    const statePaths = stage.locator("svg path[data-unit-slug]");
    await expect(statePaths).toHaveCount(37, { timeout: 20_000 });

    // Click Kano on the national map
    await stage.locator('svg path[data-unit-slug="kano"]').click();
    await expect(page).toHaveURL(/\/2027\/presidential\/state\/kano/);
    await expect(page.locator("h1")).toContainText("Kano election results");

    // Kano state map renders all 44 LGAs
    const lgaPaths = page.getByTestId("map-stage").locator("svg path[data-unit-slug]");
    await expect(lgaPaths).toHaveCount(44, { timeout: 20_000 });

    // Click Bebeji LGA (has matched GRID3 wards and INEC polling units)
    await page.getByTestId("map-stage").locator('svg path[data-unit-slug="bebeji"]').click();
    await expect(page).toHaveURL(/\/2027\/presidential\/state\/kano\/lga\/bebeji/);
    await expect(page.locator("h1")).toContainText("Bebeji, Kano");

    // LGA page displays the ward choropleth map with matched ward polygons
    const wardPaths = page.getByTestId("map-stage").locator("svg path[data-unit-slug]");
    await expect(wardPaths.first()).toBeVisible({ timeout: 20_000 });
    const wardCount = await wardPaths.count();
    expect(wardCount).toBeGreaterThan(0);

    // Hide PU dots (default ON for <400 units) so the polygon center is unobstructed, then open first ward
    const puToggle = page.getByRole("button", { name: /^Polling units/i });
    if ((await puToggle.getAttribute("aria-pressed")) === "true") {
      await puToggle.click();
    }

    // Click the first matched ward polygon to open the ward page with PU list
    const firstWardSlug = await wardPaths.first().getAttribute("data-unit-slug");
    expect(firstWardSlug).toBeTruthy();
    await wardPaths.first().click();

    await expect(page).toHaveURL(
      new RegExp(`/2027/presidential/state/kano/lga/bebeji/ward/${firstWardSlug}`)
    );

    const puSection = page.locator('section[aria-label="Polling units in ward"]');
    await expect(puSection).toBeVisible({ timeout: 20_000 });
    const puRows = puSection.locator("tbody tr");
    await expect(puRows.first()).toBeVisible();
    expect(await puRows.count()).toBeGreaterThan(0);
  });

  test("(b) anchored tooltip appears beside a hovered state inside the map stage", async ({
    page,
  }) => {
    await page.goto("/");

    const stage = page.getByTestId("map-stage");
    const kano = stage.locator('svg path[data-unit-slug="kano"]');
    await expect(kano).toBeVisible({ timeout: 20_000 });

    await stage.scrollIntoViewIfNeeded();
    await kano.hover();

    const stageBox = await stage.boundingBox();
    const kanoBox = await kano.boundingBox();
    expect(stageBox).not.toBeNull();
    expect(kanoBox).not.toBeNull();

    const tooltip = page.getByTestId("map-tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(/Kano/i);
    await expect(tooltip).toContainText("Registered voters");
    await expect(tooltip).toContainText("in");

    const tipBox = await tooltip.boundingBox();
    expect(tipBox).not.toBeNull();
    // Tooltip stays within the map stage and sits beside (not overlapping the top-left 0,0 fallback)
    expect(tipBox!.x).toBeGreaterThanOrEqual(stageBox!.x);
    expect(tipBox!.y).toBeGreaterThanOrEqual(stageBox!.y);
    expect(tipBox!.x + tipBox!.width).toBeLessThanOrEqual(stageBox!.x + stageBox!.width + 2);
    expect(tipBox!.y + tipBox!.height).toBeLessThanOrEqual(stageBox!.y + stageBox!.height + 2);

    const side = await tooltip.getAttribute("data-side");
    expect(["left", "right", "top", "bottom"]).toContain(side);
  });

  test.describe("mobile 390px tap flow", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("(c) tapping a state opens the anchored summary card and navigates on View State", async ({
      page,
    }) => {
      await page.goto("/");

      const stage = page.getByTestId("map-stage");
      const kano = stage.locator('svg path[data-unit-slug="kano"]');
      await expect(kano).toBeVisible({ timeout: 20_000 });

      // Ensure no horizontal page overflow on 390px mobile layout
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflowPx).toBeLessThanOrEqual(2);

      // First tap selects Kano and opens the anchored tooltip card
      await kano.tap();
      const tooltip = page.getByTestId("map-tooltip");
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toContainText(/Kano/i);

      const viewStateBtn = tooltip.getByRole("button", { name: /View State/i });
      await expect(viewStateBtn).toBeVisible();
      await viewStateBtn.tap();

      await expect(page).toHaveURL(/\/2027\/presidential\/state\/kano/);
      await expect(page.locator("h1")).toContainText("Kano election results");
      await expect(
        page.getByTestId("map-stage").locator("svg path[data-unit-slug]")
      ).toHaveCount(44, { timeout: 20_000 });
    });
  });

  test("(d) clicking a PU dot on Kano > Bebeji opens the PU detail result and ward side panel", async ({
    page,
  }) => {
    await page.goto("/2027/presidential/state/kano/lga/bebeji");
    await expect(page.locator("h1")).toContainText("Bebeji, Kano", { timeout: 20_000 });

    // Bebeji has 161 (< 400) units so Polling units toggle defaults ON
    const dots = page.getByTestId("pu-dots-layer").locator("circle[data-pu-code]");
    await expect(dots).toHaveCount(161, { timeout: 20_000 });
    await expect(page.getByTestId("pu-coverage-note")).toContainText(
      "161 of 161 polling units shown"
    );
    await expect(page.getByTestId("pu-tier-legend")).toBeVisible();

    // Click an estimated ward dot (unseeded in lite seed) to open its PU detail page
    const wardDot = page
      .getByTestId("pu-dots-layer")
      .locator('circle[data-pu-tier="ward"]')
      .first();
    const puCode = await wardDot.getAttribute("data-pu-code");
    expect(puCode).toBeTruthy();

    await wardDot.click();
    const expectedDashed = puCode!.replaceAll("/", "-");
    await expect(page).toHaveURL(
      new RegExp(`/2027/presidential/state/kano/lga/bebeji/ward/.+/pu/${expectedDashed}`)
    );
    await expect(page.locator("h1")).toContainText("(Demo)", { timeout: 20_000 });
    await expect(page.getByTestId("pu-generated-demo-notice")).toContainText(
      "Demo result generated for this unit"
    );
    await expect(page.getByText("Polling unit tally (Form EC8A)")).toBeVisible();
    await expect(page.getByText("Unofficial").first()).toBeVisible();
    await expect(page.getByTestId("pu-detail-tier")).toContainText(
      "Location: estimated, somewhere in this ward"
    );

    // Navigate back to the ward page and click a dot to inspect in the side panel
    await page.locator('a:has-text("← Back to")').click();
    await expect(page).toHaveURL(/\/2027\/presidential\/state\/kano\/lga\/bebeji\/ward\//);

    const wardPageDot = page
      .getByTestId("pu-dots-layer")
      .locator('circle[data-pu-code]')
      .first();
    await expect(wardPageDot).toBeVisible({ timeout: 20_000 });

    // The dot tooltip must show exactly what the side panel shows for the same unit
    await wardPageDot.hover();
    const tooltipResult = page.getByTestId("pu-tooltip-result");
    await expect(tooltipResult).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("map-tooltip")).not.toContainText("No results collated yet");
    const firstPct = tooltipResult.locator('[data-testid^="pu-tooltip-pct-"]').first();
    const leadParty = (await firstPct.getAttribute("data-testid"))!.replace("pu-tooltip-pct-", "");
    const leadPctText = (await firstPct.innerText()).trim();

    await wardPageDot.click();
    await expect(page.getByTestId(`panel-pct-${leadParty}`)).toContainText(`(${leadPctText})`, {
      timeout: 20_000,
    });

    const sidePanel = page.getByTestId("selected-pu-panel");
    await expect(sidePanel).toBeVisible();
    await expect(sidePanel).toContainText(/Valid:/);
    await expect(sidePanel.getByRole("link", { name: /Open full PU page/i })).toBeVisible();
  });
});
