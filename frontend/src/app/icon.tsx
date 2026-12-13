import { ImageResponse } from "next/og";
import { pdpIcon } from "@/lib/pdp-icon";

export const size = {
  width: 32,
  height: 32,
};

export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(pdpIcon(32), { ...size });
}
