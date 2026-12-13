import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";

// Home-screen icons for the agent app (Android needs 192 and 512 px), drawn like /apple-icon.
const SIZES = [192, 512] as const;

export const dynamic = "force-static";

export function generateStaticParams() {
  return SIZES.map((size) => ({ size: String(size) }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const size = Number((await params).size);
  if (!SIZES.includes(size as (typeof SIZES)[number])) {
    return new Response("Not found", { status: 404 });
  }
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#FFFFFF",
          borderBottom: `${Math.round(size / 11)}px solid ${brand.accentColour}`,
          color: "#333333",
          fontSize: Math.round(size * 0.45),
          fontWeight: 700,
          fontFamily: "sans-serif",
          letterSpacing: "-0.03em",
        }}
      >
        {brand.initials}
      </div>
    ),
    { width: size, height: size }
  );
}
