import { ImageResponse } from "next/og";
import { pdpIcon } from "@/lib/pdp-icon";

// Home-screen icons for the agent app (Android needs 192 and 512 px): the PDP umbrella, like /icon and /apple-icon.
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
  return new ImageResponse(pdpIcon(size), { width: size, height: size });
}
