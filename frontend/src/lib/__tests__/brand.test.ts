import { describe, expect, it } from "vitest";
import rawBrandConfig from "../../../../brand.config.json";
import rawBrandSchema from "../../../../brand.schema.json";
import {
  BrandConfigError,
  brand,
  formatPageTitle,
  getBrandInitials,
  getBrandSlug,
  validateBrandConfig,
} from "../brand";
import { resolvePublicAssetOrFallback } from "../brand-server";

describe("brand configuration loader & schema validation", () => {
  it("loads and validates root brand.config.json against brand.schema.json", () => {
    expect(brand.productName).toBe(rawBrandConfig.productName);
    expect(brand.shortName).toBe(rawBrandConfig.shortName);
    expect(brand.tagline).toBe(rawBrandConfig.tagline);
    expect(brand.domain).toBe(rawBrandConfig.domain);
    expect(brand.contactEmail).toBe(rawBrandConfig.contactEmail);
    expect(brand.accentColour).toBe(rawBrandConfig.accentColour);
    expect(brand.credits.text).toBe(rawBrandConfig.credits.text);
    expect(brand.credits.url).toBe(rawBrandConfig.credits.url);
    expect(brand.copyrightOwner).toBe(rawBrandConfig.copyrightOwner);
    expect(brand.titleTemplate).toContain("%s");
    expect(brand.titleTemplate).toContain(rawBrandConfig.productName);
  });

  it("formats page titles and derives slugs/initials deterministically", () => {
    expect(formatPageTitle("Kano Results")).toBe(brand.titleTemplate.replace("%s", "Kano Results"));
    expect(formatPageTitle("")).toBe(brand.defaultTitle);
    expect(getBrandInitials("Civic Tally")).toBe("CT");
    expect(getBrandInitials("BallotBox")).toBe("BA");
    expect(getBrandSlug("Civic Tally")).toBe("civic-tally");
    expect(getBrandSlug("Civic Tally", "_")).toBe("civic_tally");
  });

  it("rejects invalid configs against brand.schema.json", () => {
    expect(() =>
      validateBrandConfig({ ...rawBrandConfig, accentColour: "not-hex" }, rawBrandSchema)
    ).toThrow(BrandConfigError);

    expect(() =>
      validateBrandConfig({ ...rawBrandConfig, extraKey: "unexpected" }, rawBrandSchema)
    ).toThrow(BrandConfigError);

    const { productName: _removed, ...missingProduct } = rawBrandConfig;
    void _removed;
    expect(() => validateBrandConfig(missingProduct, rawBrandSchema)).toThrow(BrandConfigError);

    expect(() =>
      validateBrandConfig(
        {
          ...rawBrandConfig,
          social: { ...rawBrandConfig.social, titleTemplate: "No placeholder" },
        },
        rawBrandSchema
      )
    ).toThrow(BrandConfigError);
  });

  it("resolves existing static assets and falls back to generated routes when missing", () => {
    expect(resolvePublicAssetOrFallback("/brand/logo.webp", "/icon")).toBe("/brand/logo.webp");
    expect(resolvePublicAssetOrFallback("/brand/nonexistent-og.png", "/opengraph-image")).toBe(
      "/opengraph-image"
    );
    expect(resolvePublicAssetOrFallback("", "/wordmark")).toBe("/wordmark");
    expect(resolvePublicAssetOrFallback("/opengraph-image", "/opengraph-image")).toBe(
      "/opengraph-image"
    );
  });
});
