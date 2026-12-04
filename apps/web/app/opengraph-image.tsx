import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
export const alt = "TaraSpace study and workspace assistant";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const colors = {
  background: "#0A0A0A",
  surface: "#111111",
  surfaceStrong: "#1A1A1A",
  border: "#2A2A2A",
  text: "#EDEDED",
  secondary: "#A1A1A1",
  quiet: "#777777",
  accent: "#6E87E8",
  accentSoft: "#172044",
  success: "#4CC38A",
  warning: "#F2A65A",
};

const logoData = await readFile(join(process.cwd(), "public", "brand", "tara-mark.png"), "base64");
const logoSrc = `data:image/png;base64,${logoData}`;

export default function Image() {
  return new ImageResponse(
    <div style={{ backgroundColor: colors.background, color: colors.text, display: "flex", height: "100%", overflow: "hidden", padding: 58, position: "relative", width: "100%" }}>
      <div style={{ display: "flex", flex: 1, flexDirection: "column", justifyContent: "space-between", paddingRight: 52 }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <BrandMark />
          <div style={{ color: colors.accent, display: "flex", fontSize: 17, fontWeight: 700, letterSpacing: 1.5, marginTop: 62 }}>STUDY & WORKSPACE</div>
          <div style={{ display: "flex", fontSize: 68, fontWeight: 700, letterSpacing: -3.5, lineHeight: 0.98, marginTop: 22, maxWidth: 690 }}>Make room for better thinking.</div>
          <div style={{ color: colors.secondary, display: "flex", fontSize: 25, lineHeight: 1.4, marginTop: 30, maxWidth: 650 }}>Learn a topic, work through ideas, and keep it all together.</div>
        </div>
        <div style={{ color: colors.quiet, display: "flex", fontSize: 17, gap: 26 }}><span>Ask</span><span>Learn</span><span>Practice</span><span>Organize</span></div>
      </div>

      <div style={{ backgroundColor: colors.surface, border: `1px solid ${colors.border}`, display: "flex", flexDirection: "column", height: 500, marginTop: 7, width: 365 }}>
        <div style={{ alignItems: "center", borderBottom: `1px solid ${colors.border}`, display: "flex", height: 58, justifyContent: "space-between", padding: "0 20px" }}>
          <div style={{ alignItems: "center", display: "flex", fontSize: 16, fontWeight: 600, gap: 10 }}><span style={{ backgroundColor: colors.accent, borderRadius: 8, display: "flex", height: 8, width: 8 }} />Your study space</div>
          <div style={{ color: colors.quiet, display: "flex", fontSize: 13 }}>EXAMPLE</div>
        </div>

        <div style={{ display: "flex", flex: 1, position: "relative" }}>
          <div style={{ backgroundColor: colors.accentSoft, border: `1px solid ${colors.accent}`, display: "flex", flexDirection: "column", left: 24, padding: 15, position: "absolute", top: 35, width: 146 }}>
            <div style={{ color: colors.accent, display: "flex", fontSize: 12 }}>QUESTION</div>
            <div style={{ display: "flex", fontSize: 17, fontWeight: 600, marginTop: 7 }}>How does it work?</div>
          </div>
          <div style={{ backgroundColor: colors.surfaceStrong, border: `1px solid ${colors.border}`, display: "flex", flexDirection: "column", padding: 15, position: "absolute", right: 22, top: 139, width: 176 }}>
            <div style={{ color: colors.warning, display: "flex", fontSize: 12 }}>INVESTIGATE</div>
            <div style={{ display: "flex", fontSize: 16, fontWeight: 600, lineHeight: 1.3, marginTop: 7 }}>Explore the key ideas.</div>
          </div>
          <div style={{ backgroundColor: colors.surfaceStrong, border: `1px solid ${colors.border}`, bottom: 38, display: "flex", flexDirection: "column", left: 30, padding: 15, position: "absolute", width: 158 }}>
            <div style={{ color: colors.success, display: "flex", fontSize: 12 }}>YOUR WORK</div>
            <div style={{ display: "flex", fontSize: 16, fontWeight: 600, marginTop: 7 }}>Questions and notes</div>
          </div>

          <div style={{ backgroundColor: colors.accent, display: "flex", height: 2, left: 140, position: "absolute", top: 145, transform: "rotate(28deg)", width: 120 }} />
          <div style={{ backgroundColor: colors.secondary, display: "flex", height: 2, left: 130, position: "absolute", top: 300, transform: "rotate(-29deg)", width: 128 }} />
          <div style={{ backgroundColor: colors.accent, display: "flex", height: 10, position: "absolute", right: 91, top: 190, transform: "rotate(45deg)", width: 10 }} />
          <div style={{ backgroundColor: colors.secondary, borderRadius: 8, bottom: 114, display: "flex", height: 9, left: 174, position: "absolute", width: 9 }} />
        </div>

        <div style={{ borderTop: `1px solid ${colors.border}`, color: colors.quiet, display: "flex", fontSize: 14, justifyContent: "space-between", padding: "15px 20px" }}><span>Question → understanding → action</span><span style={{ color: colors.accent }}>TaraSpace</span></div>
      </div>
    </div>,
    size,
  );
}

function BrandMark() {
  return (
    <div style={{ alignItems: "center", display: "flex", gap: 14 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={logoSrc} alt="" height={34} width={34} />
      <div style={{ display: "flex", fontSize: 27, fontWeight: 700, letterSpacing: -1 }}>TaraSpace</div>
    </div>
  );
}
