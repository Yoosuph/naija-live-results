import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { t } from "../i18n";

describe("English strings", () => {
  it("has no empty messages", () => {
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim(), key).not.toBe("");
    }
  });

  it("interpolates variables", () => {
    expect(t("outbox.waiting", { n: 3 })).toBe("3 waiting to send");
  });

  it("leaves a missing variable visible instead of throwing", () => {
    expect(t("outbox.waiting")).toBe("{n} waiting to send");
  });
});
