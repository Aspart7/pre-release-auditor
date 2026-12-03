import { ImageResponse } from "next/og";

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
          padding: "56px 64px",
          background: "linear-gradient(135deg, #0D1321 0%, #141D33 55%, #18233C 100%)",
          color: "#F4F0E8",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
          border: "1px solid rgba(255, 180, 91, 0.25)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "44px",
              height: "44px",
              borderRadius: "10px",
              background: "#FFB45B",
              color: "#101625",
              fontSize: "20px",
              fontWeight: 800,
            }}
          >
            PA
          </div>
          <div
            style={{
              fontSize: "20px",
              fontWeight: 600,
              color: "#FFB45B",
              letterSpacing: "0.06em",
              textTransform: "uppercase",
            }}
          >
            Diagnostic Studio · Chromium + OWASP + DOM
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "980px" }}>
          <div
            style={{
              fontSize: "60px",
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: "-0.02em",
              color: "#F4F0E8",
            }}
          >
            Pre-Release Site Auditor
          </div>
          <div
            style={{
              fontSize: "29px",
              lineHeight: 1.35,
              color: "#D8D3C9",
            }}
          >
            One scan renders 1280×800 Chromium UX pins, computes a live OWASP Grade (A+..F), and verifies end-to-end flows before release.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(244, 240, 232, 0.14)",
            paddingTop: "24px",
            fontSize: "22px",
            color: "#B5B1A7",
          }}
        >
          <div style={{ display: "flex", gap: "18px", color: "#34D399", fontWeight: 700 }}>
            <span>Chromium 1280×800 UX</span>
            <span style={{ color: "#FFB45B" }}>·</span>
            <span>OWASP Grade A+..F</span>
            <span style={{ color: "#FFB45B" }}>·</span>
            <span>E2E 0 → 1</span>
          </div>
          <div style={{ color: "#F4F0E8", fontWeight: 700 }}>pre-release-auditor.vercel.app</div>
        </div>
      </div>
    ),
    {
      ...size,
    }
  );
}
