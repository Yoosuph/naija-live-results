import { expect, test } from "@playwright/test";

type Box = { label: string; x: number; y: number; w: number; h: number; scrollClipped: boolean };

// Every visible interactive item in the header, with its on-screen box.
async function headerBoxes(page: import("@playwright/test").Page): Promise<Box[]> {
  return page.evaluate(() => {
    const header = document.querySelector("header");
    if (!header) return [];
    const els = [...header.querySelectorAll<HTMLElement>("a, input, button")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    });
    // Drop elements nested inside another collected element (e.g. a span inside a link).
    const leaves = els.filter((el) => !els.some((o) => o !== el && o.contains(el)));
    return leaves.map((el) => {
      const r = el.getBoundingClientRect();
      const scroller = el.closest<HTMLElement>("nav");
      const inScroller = !!scroller && getComputedStyle(scroller).overflowX !== "visible";
      return {
        label: `${el.tagName}:${(el.textContent || el.getAttribute("placeholder") || "").trim().slice(0, 24)}`,
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
        scrollClipped: inScroller,
      };
    });
  });
}

for (const width of [1440, 1280, 1024, 768, 390]) {
  test(`header items never overlap or clip at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.locator("header")).toBeVisible();
    const boxes = await headerBoxes(page);
    expect(boxes.length).toBeGreaterThan(5);

    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const hit = a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
        if (hit) overlaps.push(`${a.label} x ${b.label}`);
      }
    }
    expect(overlaps, "header items overlap").toEqual([]);

    // Items outside the horizontally scrolling race nav must sit fully on screen.
    const clipped = boxes
      .filter((b) => !b.scrollClipped && (b.x < -1 || b.x + b.w > width + 1))
      .map((b) => b.label);
    expect(clipped, "header items clipped").toEqual([]);

    // Exactly one search field is visible at any width.
    const visibleSearch = await page.locator('header input:visible').count();
    expect(visibleSearch).toBe(1);
  });
}
