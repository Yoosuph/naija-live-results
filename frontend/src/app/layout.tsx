import type { Metadata } from "next";
import { Source_Sans_3 } from "next/font/google";
import type { CSSProperties, ReactNode } from "react";
import "./globals.css";
import { ServiceWorkerRegistrar } from "@/components/ServiceWorkerRegistrar";
import { brand } from "@/lib/brand";
import { resolveBrandAssetsServer } from "@/lib/brand-server";

const sourceSans3 = Source_Sans_3({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-source-sans-3",
  display: "swap",
});

// Private situation room: nothing here may be indexed or previewed by crawlers.
export function generateMetadata(): Metadata {
  const assets = resolveBrandAssetsServer(brand);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || `https://${brand.domain}`;

  return {
    metadataBase: new URL(siteUrl),
    title: {
      default: brand.defaultTitle,
      template: brand.titleTemplate,
    },
    description: brand.social.description,
    applicationName: brand.productName,
    robots: { index: false, follow: false },
    icons: {
      icon: assets.favicon,
      apple: "/apple-icon",
    },
    manifest: "/manifest.webmanifest",
  };
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en-GB"
      className={sourceSans3.variable}
      style={{ "--brand-accent": brand.accentColour } as CSSProperties}
    >
      <body className="min-h-screen flex flex-col bg-white text-[#333333] text-[14px] leading-[1.4] antialiased">
        <ServiceWorkerRegistrar />
        {children}
      </body>
    </html>
  );
}
