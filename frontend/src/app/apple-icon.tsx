import { ImageResponse } from "next/og";
import { pdpIcon } from "@/lib/pdp-icon";

export const size = {
  width: 180,
  height: 180,
};

export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(pdpIcon(180), { ...size });
}
