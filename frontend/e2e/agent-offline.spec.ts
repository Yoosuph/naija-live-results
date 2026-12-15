import fs from "node:fs";
import { expect, test } from "@playwright/test";

interface AgentFixture {
  agentPhone: string;
  agentPin: string;
}

function loadFixture(): AgentFixture {
  const fixturePath = process.env.E2E_FIXTURE_FILE;
  if (!fixturePath || !fs.existsSync(fixturePath)) {
    throw new Error(`Missing E2E fixture file at ${fixturePath ?? "(unset)"}`);
  }
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf-8")) as Partial<AgentFixture>;
  if (!fixture.agentPhone || !fixture.agentPin) {
    throw new Error("E2E fixture has no agentPhone/agentPin");
  }
  return fixture as AgentFixture;
}

test.describe("Agent app offline", () => {
  test("agent reports an incident offline and it syncs when back online", async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(120_000);
    const { agentPhone, agentPin } = loadFixture();

    await page.goto("/agent");
    await expect(page.getByRole("heading", { name: "Agent sign in" })).toBeVisible();
    await page.getByLabel("Phone number").fill(agentPhone);
    await page.getByLabel("6-digit PIN").fill(agentPin);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Dagwaje Pri. School")).toBeVisible();

    // The service worker must be installed and in control before the network goes away.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) =>
          navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), {
            once: true,
          })
        );
      }
    });

    await context.setOffline(true);

    // The incident form has never been opened online: it must work from the cached page.
    await page.getByRole("link", { name: /Report an incident/ }).click();
    await expect(page.getByRole("heading", { name: "Report an incident" })).toBeVisible();
    await page.getByLabel("What happened?").selectOption("violence");
    await page.getByLabel("Describe what you see").fill("E2E test");
    await page
      .getByRole("radiogroup", { name: "Is it still happening?" })
      .getByText("Yes")
      .click();
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("1 waiting to send")).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await expect(page.getByText("Dagwaje Pri. School")).toBeVisible();
    await expect(page.getByText("1 waiting to send")).toBeVisible();

    await context.setOffline(false);
    // Real browsers fire `online` when the network returns; Playwright's offline
    // emulation does not, so fire it as the phone's browser would.
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByText("All sent")).toBeVisible({ timeout: 40_000 });

    const { token, deviceId } = await page.evaluate(() => ({
      token: localStorage.getItem("pdp-agent-token"),
      deviceId: localStorage.getItem("pdp-agent-device-id"),
    }));
    expect(token).toBeTruthy();
    const res = await request.get(`${process.env.E2E_API_URL}/api/agent/reports`, {
      headers: { Authorization: `Bearer ${token}`, "X-Device-ID": deviceId ?? "" },
    });
    expect(res.ok()).toBeTruthy();
    const reports = (await res.json()) as { type: string }[];
    expect(reports.filter((r) => r.type === "incident")).toHaveLength(1);
  });
});
