import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";

export const size = {
  width: 1200,
  height: 630,
};

export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#FFFFFF",
          padding: "56px 72px",
          borderTop: "12px solid #333333",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <div
            style={{
              width: "10px",
              height: "44px",
              backgroundColor: brand.accentColour,
            }}
          />
          <div
            style={{
              fontSize: 34,
              fontWeight: 700,
              color: "#333333",
              letterSpacing: "-0.01em",
            }}
          >
            {brand.shortName}
          </div>
          <div style={{ fontSize: 28, color: "#CCCCCC" }}>|</div>
          <div style={{ fontSize: 28, fontWeight: 600, color: "#666666" }}>
            2027 Election Results
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div
            style={{
              fontSize: 64,
              fontWeight: 700,
              color: "#333333",
              lineHeight: 1.1,
            }}
          >
            {brand.productName}
          </div>
          <div
            style={{
              fontSize: 32,
              fontWeight: 400,
              color: "#555555",
              lineHeight: 1.3,
            }}
          >
            {brand.tagline}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "2px solid #DDDDDD",
            paddingTop: "24px",
            fontSize: 22,
            color: "#666666",
          }}
        >
          <div>{brand.domain}</div>
          <div>{brand.credits.text}</div>
        </div>
      </div>
    ),
    { ...size }
  );
}
