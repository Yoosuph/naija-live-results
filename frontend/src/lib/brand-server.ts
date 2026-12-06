import fs from "node:fs";
import path from "node:path";
import { brand, type ResolvedBrandConfig } from "./brand";

const GENERATED_ROUTES = new Set([
  "/icon",
  "/apple-icon",
  "/opengraph-image",
  "/twitter-image",
  "/wordmark",
]);

function publicFileExists(assetPath: string): boolean {
  const rel = assetPath.replace(/^\/+/, "");
  const candidates = [
    path.join(process.cwd(), "public", rel),
    path.join(process.cwd(), "frontend", "public", rel),
  ];
  return candidates.some((candidate) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

export function resolvePublicAssetOrFallback(
  configuredPath: string | undefined,
  fallbackRoute: string
): string {
  const trimmed = configuredPath?.trim() ?? "";
  if (!trimmed) {
    return fallbackRoute;
  }
  if (/^https?:\/\//i.test(trimmed) || GENERATED_ROUTES.has(trimmed)) {
    return trimmed;
  }
  return publicFileExists(trimmed) ? trimmed : fallbackRoute;
}

export function resolveBrandAssetsServer(config: ResolvedBrandConfig = brand) {
  return {
    logo: resolvePublicAssetOrFallback(config.assets.logo, "/icon"),
    wordmark: resolvePublicAssetOrFallback(config.assets.wordmark, "/wordmark"),
    favicon: resolvePublicAssetOrFallback(config.assets.favicon, "/icon"),
    ogImage: resolvePublicAssetOrFallback(config.assets.ogImage, "/opengraph-image"),
    creditsLogo: resolvePublicAssetOrFallback(config.assets.creditsLogo, "/brand/logo.webp"),
  };
}
