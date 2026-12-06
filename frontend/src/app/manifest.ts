import type { MetadataRoute } from "next";
import { brand } from "@/lib/brand";
import { resolveBrandAssetsServer } from "@/lib/brand-server";

export default function manifest(): MetadataRoute.Manifest {
  const assets = resolveBrandAssetsServer(brand);
  return {
    name: brand.productName,
    short_name: brand.shortName,
    description: brand.social.description,
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: brand.accentColour,
    icons: [
      {
        src: assets.favicon,
        sizes: "32x32",
        type: "image/png",
      },
      {
        src: "/apple-icon",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  };
}
