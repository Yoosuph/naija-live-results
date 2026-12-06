import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";

export const size = {
  width: 32,
  height: 32,
};

export const contentType = "image/png";

export default function Icon() {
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
          borderBottom: `4px solid ${brand.accentColour}`,
          color: "#333333",
          fontSize: 16,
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
