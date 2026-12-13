// Taraspace's look, for video: the dark tokens of packages/ui/src/tokens.css, Geist, and
// pieces drawn like the web's (window, buttons, stars, cursor), all driven by the frame.
import { loadFont } from "@remotion/google-fonts/Geist";
import { loadFont as loadMono } from "@remotion/google-fonts/GeistMono";
import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

export const { fontFamily: SANS } = loadFont("normal", { weights: ["400", "500", "600"], subsets: ["latin"] });
export const { fontFamily: MONO } = loadMono("normal", { weights: ["400"], subsets: ["latin"] });

// The dark theme from packages/ui/src/tokens.css.
export const C = {
  background: "#17110F",
  foreground: "#F4EAE0",
  card: "#241A16",
  secondary: "#2A1F1A",
  muted: "#B5A394",
  accent: "#F0A272",
  accentFg: "#2A140B",
  border: "#46362D",
  input: "#6A5648",
  highlightBg: "#4A2B1D",
  highlightFg: "#FBE3D2",
  ascend: "#F5C97A",
  mark: "#5166FF",
};

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

export function useVertical() {
  const { width, height } = useVideoConfig();
  return height > width;
}

/** A spring with no bounce, starting at `delay` frames. */
export function useIn(delay = 0, damping = 200) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping } });
}

/** Rises and fades in. */
export function Rise({ delay = 0, distance = 40, children, style }: { delay?: number; distance?: number; children: ReactNode; style?: CSSProperties }) {
  const p = useIn(delay);
  return <div style={{ opacity: p, transform: `translateY(${(1 - p) * distance}px)`, ...style }}>{children}</div>;
}

/** The background every scene sits on: the page colour, two slow warm glows and grain. */
export function Backdrop({ hue = 0 }: { hue?: number }) {
  const frame = useCurrentFrame();
  const a = frame / 90;
  return (
    <AbsoluteFill style={{ background: C.background }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(60% 50% at ${30 + Math.sin(a) * 8}% ${25 + Math.cos(a * 0.7) * 6}%, rgba(240,162,114,${0.16 + hue * 0.08}), transparent 70%),
            radial-gradient(50% 45% at ${75 + Math.cos(a * 0.8) * 6}% ${80 + Math.sin(a * 0.6) * 6}%, rgba(81,102,255,${0.09 + hue * 0.05}), transparent 70%)`,
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(${C.foreground}0a 1px, transparent 1px), linear-gradient(90deg, ${C.foreground}0a 1px, transparent 1px)`,
          backgroundSize: "64px 64px",
          maskImage: "radial-gradient(70% 60% at 50% 50%, black, transparent)",
          opacity: 0.6,
        }}
      />
      <Grain />
    </AbsoluteFill>
  );
}

function Grain() {
  const frame = useCurrentFrame();
  const seed = Math.floor(frame / 2) % 8;
  return (
    <AbsoluteFill style={{ opacity: 0.07, mixBlendMode: "overlay", pointerEvents: "none" }}>
      <svg width="100%" height="100%">
        <filter id={`g${seed}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed={seed} stitchTiles="stitch" />
        </filter>
        <rect width="100%" height="100%" filter={`url(#g${seed})`} />
      </svg>
    </AbsoluteFill>
  );
}

export function Mark({ size }: { size: number }) {
  return <Img src={staticFile("brand/tara-mark.svg")} style={{ width: size, height: size, objectFit: "contain" }} />;
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: size * 0.36, fontWeight: 600, fontSize: size * 0.54, letterSpacing: "-0.02em", color: C.foreground }}>
      <Mark size={size} />
      TaraSpace
    </div>
  );
}

/** A browser window on taraspace.space, the way the product is seen. */
export function Window({ url, width, height, children, style }: { url: string; width: number; height: number; children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        width,
        height,
        borderRadius: 20,
        overflow: "hidden",
        background: C.background,
        border: `1px solid ${C.border}`,
        boxShadow: "0 40px 120px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.03) inset",
        display: "flex",
        flexDirection: "column",
        ...style,
      }}
    >
      <div style={{ height: 52, display: "flex", alignItems: "center", gap: 10, padding: "0 20px", background: C.card, borderBottom: `1px solid ${C.border}` }}>
        {["#F27B7B", "#F5C97A", "#8FC79A"].map((c) => (
          <div key={c} style={{ width: 13, height: 13, borderRadius: 99, background: c, opacity: 0.8 }} />
        ))}
        <div
          style={{
            marginLeft: 18,
            flex: 1,
            maxWidth: 520,
            height: 32,
            borderRadius: 99,
            background: C.background,
            border: `1px solid ${C.border}`,
            display: "flex",
            alignItems: "center",
            padding: "0 16px",
            fontSize: 16,
            color: C.muted,
          }}
        >
          {url}
        </div>
      </div>
      <div style={{ flex: 1, position: "relative" }}>{children}</div>
    </div>
  );
}

/** The `accent` button variant. `pressed` is 0 to 1. */
export function AccentButton({ children, pressed = 0, style }: { children: ReactNode; pressed?: number; style?: CSSProperties }) {
  return (
    <div
      style={{
        height: 56,
        padding: "0 28px",
        borderRadius: 12,
        background: C.accent,
        color: C.accentFg,
        fontWeight: 500,
        fontSize: 20,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        transform: `scale(${1 - pressed * 0.04})`,
        filter: `brightness(${1 - pressed * 0.12})`,
        boxShadow: `0 10px 40px rgba(240,162,114,${0.25 - pressed * 0.15})`,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function OutlineButton({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        height: 56,
        padding: "0 26px",
        borderRadius: 12,
        border: `1px solid ${C.border}`,
        background: C.secondary,
        color: C.foreground,
        fontWeight: 500,
        fontSize: 20,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Five stars; `value` may be fractional while filling. */
export function Stars({ value, size = 28, pop = [] as number[] }: { value: number; size?: number; pop?: number[] }) {
  return (
    <div style={{ display: "flex", gap: size * 0.12 }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = Math.max(0, Math.min(1, value - (n - 1)));
        return (
          <span key={n} style={{ position: "relative", fontSize: size, lineHeight: 1, transform: `scale(${1 + (pop[n - 1] ?? 0) * 0.35})`, display: "inline-block" }}>
            <span style={{ color: C.accent, opacity: 0.25 }}>★</span>
            <span style={{ position: "absolute", inset: 0, color: C.accent, opacity: on }}>★</span>
          </span>
        );
      })}
    </div>
  );
}

/** A pointer that glides between points. `path` is [frame, x, y][]; `clicks` are frames. */
export function Cursor({ path, clicks = [] }: { path: [number, number, number][]; clicks?: number[] }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  let x = path[0][1];
  let y = path[0][2];
  for (let i = 1; i < path.length; i++) {
    const [f, px, py] = path[i];
    const prevF = path[i - 1][0];
    const p = spring({ frame: frame - prevF, fps, config: { damping: 200 }, durationInFrames: Math.max(1, f - prevF) });
    x += (px - path[i - 1][1]) * p;
    y += (py - path[i - 1][2]) * p;
  }
  const press = clicks.reduce((m, c) => Math.max(m, interpolate(frame, [c - 2, c, c + 6], [0, 1, 0], clamp)), 0);
  const ring = clicks.map((c) => frame - c).find((d) => d >= 0 && d < 18);
  const appear = interpolate(frame, [path[0][0], path[0][0] + 8], [0, 1], clamp);
  return (
    <div style={{ position: "absolute", left: x, top: y, opacity: appear, pointerEvents: "none", zIndex: 50 }}>
      {ring !== undefined ? (
        <div
          style={{
            position: "absolute",
            left: -26,
            top: -26,
            width: 52,
            height: 52,
            borderRadius: 99,
            border: `2px solid ${C.accent}`,
            transform: `scale(${0.4 + ring / 12})`,
            opacity: 1 - ring / 18,
          }}
        />
      ) : null}
      <svg width="34" height="34" viewBox="0 0 24 24" style={{ transform: `scale(${1 - press * 0.15})`, transformOrigin: "4px 3px", filter: "drop-shadow(0 4px 10px rgba(0,0,0,0.5))" }}>
        <path d="M4 3l7.5 17 2.2-7.1L21 10.6z" fill={C.foreground} stroke={C.background} strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

/** Text typed out by frame, with a caret. */
export function Typed({ text, from, cps = 26, caret = true }: { text: string; from: number; cps?: number; caret?: boolean }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const n = Math.max(0, Math.floor(((frame - from) / fps) * cps));
  const done = n >= text.length;
  const blink = Math.floor(frame / 15) % 2 === 0;
  return (
    <>
      {text.slice(0, n)}
      {caret && frame >= from && (!done || blink) ? <span style={{ display: "inline-block", width: 2, height: "1em", background: C.accent, marginLeft: 2, verticalAlign: "-0.15em" }} /> : null}
    </>
  );
}

/** Frames, from `from`, at which each typed character lands (for key sounds). */
export function typedFrames(text: string, from: number, fps: number, cps = 26, every = 2) {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += every) if (text[i] !== " ") out.push(Math.round(from + (i / cps) * fps));
  return out;
}
