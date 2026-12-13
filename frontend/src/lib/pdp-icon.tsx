// App icon artwork (favicon, Apple touch icon, Android home-screen icons) for ImageResponse:
// the PDP umbrella on white with a green-white-red band along the bottom.
import { PDP_CANOPY, PDP_CANOPY_OUTLINE, PDP_GREEN, PDP_HANDLE, PDP_RED } from "@/components/PdpBrand";

export function pdpIcon(size: number) {
  const band = Math.max(2, Math.round(size / 10));
  const mark = Math.round(size * 0.78);
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "#FFFFFF",
      }}
    >
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg width={mark} height={mark} viewBox="0 0 64 64">
          {PDP_CANOPY.map((wedge) => (
            <path key={wedge.fill} d={wedge.d} fill={wedge.fill} />
          ))}
          <path d={PDP_CANOPY_OUTLINE} fill="none" stroke={PDP_GREEN} strokeWidth={2.5} />
          <path d={PDP_HANDLE} fill="none" stroke="#333333" strokeWidth={4} strokeLinecap="round" />
        </svg>
      </div>
      <div style={{ display: "flex", height: band }}>
        <div style={{ flex: 1, backgroundColor: PDP_GREEN }} />
        <div style={{ flex: 1, backgroundColor: "#FFFFFF" }} />
        <div style={{ flex: 1, backgroundColor: PDP_RED }} />
      </div>
    </div>
  );
}
