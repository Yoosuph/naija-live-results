import brandConfigJson from "../../../brand.config.json";
import brandSchemaJson from "../../../brand.schema.json";

export interface BrandAssetsConfig {
  logo: string;
  wordmark: string;
  favicon: string;
  ogImage: string;
  creditsLogo?: string;
}

export interface BrandSocialConfig {
  titleTemplate: string;
  defaultTitle: string;
  description: string;
  twitterHandle: string;
}

export interface BrandCreditsConfig {
  text: string;
  url: string;
}

export interface BrandConfig {
  $schema?: string;
  productName: string;
  shortName: string;
  tagline: string;
  domain: string;
  domainNote?: string;
  contactEmail: string;
  accentColour: string;
  assets: BrandAssetsConfig;
  social: BrandSocialConfig;
  credits: BrandCreditsConfig;
  copyrightOwner: string;
}

export interface ResolvedBrandConfig extends BrandConfig {
  slug: string;
  storageKeyPrefix: string;
  initials: string;
  titleTemplate: string;
  defaultTitle: string;
  resolvedAssets: {
    logo: string;
    wordmark: string;
    favicon: string;
    ogImage: string;
    creditsLogo: string;
  };
}

interface JsonSchemaNode {
  type?: string;
  required?: string[];
  additionalProperties?: boolean;
  properties?: Record<string, JsonSchemaNode>;
  minLength?: number;
  pattern?: string;
}

export class BrandConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrandConfigError";
  }
}

function validateSchemaNode(data: unknown, schema: JsonSchemaNode, path = "$"): void {
  if (schema.type === "object") {
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      throw new BrandConfigError(`${path}: expected object`);
    }
    const record = data as Record<string, unknown>;
    for (const reqKey of schema.required ?? []) {
      if (!(reqKey in record)) {
        throw new BrandConfigError(`${path}.${reqKey}: missing required property`);
      }
    }
    const props = schema.properties ?? {};
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in props)) {
          throw new BrandConfigError(`${path}.${key}: unexpected property`);
        }
      }
    }
    for (const [key, value] of Object.entries(record)) {
      const propSchema = props[key];
      if (propSchema) {
        validateSchemaNode(value, propSchema, `${path}.${key}`);
      }
    }
    return;
  }

  if (schema.type === "string") {
    if (typeof data !== "string") {
      throw new BrandConfigError(`${path}: expected string`);
    }
    if (typeof schema.minLength === "number" && data.length < schema.minLength) {
      throw new BrandConfigError(
        `${path}: length ${data.length} is shorter than minLength ${schema.minLength}`
      );
    }
    if (typeof schema.pattern === "string") {
      const regex = new RegExp(schema.pattern);
      if (!regex.test(data)) {
        throw new BrandConfigError(`${path}: value "${data}" does not match pattern ${schema.pattern}`);
      }
    }
  }
}

function expandTokens(template: string, cfg: BrandConfig): string {
  return template
    .replaceAll("{productName}", cfg.productName)
    .replaceAll("{shortName}", cfg.shortName)
    .replaceAll("{tagline}", cfg.tagline)
    .replaceAll("{domain}", cfg.domain);
}

export function getBrandSlug(name: string, sep = "-"): string {
  const parts = name.toLowerCase().match(/[a-z0-9]+/g);
  return parts && parts.length > 0 ? parts.join(sep) : "app";
}

export function getBrandInitials(name: string): string {
  const words = name.trim().match(/[A-Za-z0-9]+/g);
  if (!words || words.length === 0) return "EL";
  if (words.length === 1) {
    return words[0]!.slice(0, 2).toUpperCase();
  }
  return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
}

export function validateBrandConfig(
  data: unknown,
  schema: unknown = brandSchemaJson
): ResolvedBrandConfig {
  validateSchemaNode(data, schema as JsonSchemaNode, "$");
  const raw = data as BrandConfig;
  const slug = getBrandSlug(raw.productName, "-");
  const storageKeyPrefix = getBrandSlug(raw.productName, "_");
  return {
    ...raw,
    slug,
    storageKeyPrefix,
    initials: getBrandInitials(raw.shortName),
    titleTemplate: expandTokens(raw.social.titleTemplate, raw),
    defaultTitle: expandTokens(raw.social.defaultTitle, raw),
    resolvedAssets: {
      logo: raw.assets.logo || "/icon",
      wordmark: raw.assets.wordmark || "/wordmark",
      favicon: raw.assets.favicon || "/icon",
      ogImage: raw.assets.ogImage || "/opengraph-image",
      creditsLogo: raw.assets.creditsLogo || "/brand/logo.webp",
    },
  };
}

export const brand: ResolvedBrandConfig = validateBrandConfig(brandConfigJson, brandSchemaJson);

export function getBrandConfig(): ResolvedBrandConfig {
  return brand;
}

export function formatPageTitle(
  pageTitle?: string | null,
  config: ResolvedBrandConfig = brand
): string {
  const trimmed = pageTitle?.trim();
  if (!trimmed) {
    return config.defaultTitle;
  }
  return config.titleTemplate.replace("%s", trimmed);
}
