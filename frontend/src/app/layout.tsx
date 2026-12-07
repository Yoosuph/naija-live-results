import type { Metadata } from "next";
import { Source_Sans_3 } from "next/font/google";
import { Suspense, type CSSProperties, type ReactNode } from "react";
import "./globals.css";
import { AnalyticsTracker } from "@/components/AnalyticsTracker";
import { DemoBanner } from "@/components/DemoBanner";
import { ServiceWorkerRegistrar } from "@/components/ServiceWorkerRegistrar";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { brand } from "@/lib/brand";
import { resolveBrandAssetsServer } from "@/lib/brand-server";

const sourceSans3 = Source_Sans_3({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-source-sans-3",
  display: "swap",
});

export function generateMetadata(): Metadata {
  const assets = resolveBrandAssetsServer(brand);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || `https://${brand.domain}`;
  const twitterHandle = brand.social.twitterHandle.trim();

  return {
    metadataBase: new URL(siteUrl),
    title: {
      default: brand.defaultTitle,
      template: brand.titleTemplate,
    },
    description: brand.social.description,
    applicationName: brand.productName,
    icons: {
      icon: assets.favicon,
      apple: "/apple-icon",
    },
    manifest: "/manifest.webmanifest",
    openGraph: {
      type: "website",
      siteName: brand.productName,
      title: brand.defaultTitle,
      description: brand.social.description,
      url: "/",
      images: [
        {
          url: assets.ogImage,
          width: 1200,
          height: 630,
          alt: `${brand.productName} — ${brand.tagline}`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: brand.defaultTitle,
      description: brand.social.description,
      images: [assets.ogImage],
      ...(twitterHandle ? { site: twitterHandle, creator: twitterHandle } : {}),
    },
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
        <DemoBanner />
        <ServiceWorkerRegistrar />
        <Suspense fallback={null}>
          <AnalyticsTracker />
        </Suspense>
        <SiteHeader />
        <main className="flex-1 w-full bg-white py-5 sm:py-6">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
