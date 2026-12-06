import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";

export const size = {
  width: 180,
  height: 180,
};

export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#FFFFFF",
          borderBottom: `16px solid ${brand.accentColour}`,
          color: "#333333",
          fontSize: 82,
          fontWeight: 700,
          fontFamily: "sans-serif",
          letterSpacing: "-0.03em",
        }}
      >
        {brand.initials}
      </div>
    ),
    { ...size }
  );
}
