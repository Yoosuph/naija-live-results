import { brand } from "@/lib/brand";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export async function GET(): Promise<Response> {
  const label = escapeXml(brand.shortName);
  const width = Math.max(120, Math.round(brand.shortName.length * 14 + 34));
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="32" viewBox="0 0 ${width} 32" role="img" aria-label="${label}">`,
    `<rect x="0" y="6" width="4" height="7" fill="#007A33" />`,
    `<rect x="0" y="13" width="4" height="6" fill="#FFFFFF" stroke="#DDDDDD" stroke-width="0.5" />`,
    `<rect x="0" y="19" width="4" height="7" fill="#E0221E" />`,
    `<text x="14" y="22" fill="#333333" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="18" font-weight="700" letter-spacing="-0.3">${label}</text>`,
    `</svg>`,
  ].join("");

  return new Response(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
