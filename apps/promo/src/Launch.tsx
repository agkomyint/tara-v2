import type { ReactNode } from "react";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import { AbsoluteFill, Audio, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

import { Ask, Cta, Hook, Offer, Real, Share, SignIn, Write } from "./scenes";
import { LINES, type LineId } from "./script";
import { C, clamp, SANS, useVertical } from "./ui";
import voice from "./voice.json";

export const FPS = 30;
const T = 14; // frames each transition overlaps
const LEAD = 10; // frames before the voice starts in a scene
const TAIL = 22; // frames after it ends

// The least time each scene needs for what it shows, in frames.
const MIN: Record<LineId, number> = { hook: 100, real: 105, signin: 150, write: 190, ask: 135, share: 120, offer: 200, cta: 150 };
const SCENES: Record<LineId, () => ReactNode> = { hook: Hook, real: Real, signin: SignIn, write: Write, ask: Ask, share: Share, offer: Offer, cta: Cta };
const CAPTIONED: LineId[] = ["real", "signin", "write", "ask", "share"];

type Voice = Record<string, { seconds: number; words: { text: string; start: number; end: number }[] }>;
const V = voice as Voice;

export const PLAN = (() => {
  let at = 0;
  return LINES.map((line, i) => {
    const frames = Math.max(MIN[line.id], LEAD + Math.ceil(V[line.id].seconds * FPS) + TAIL);
    const start = at;
    at += frames - (i < LINES.length - 1 ? T : 0);
    return { id: line.id, frames, start, voiceAt: start + LEAD };
  });
})();
export const TOTAL = PLAN.at(-1)!.start + PLAN.at(-1)!.frames;

export function Launch() {
  return (
    <AbsoluteFill style={{ background: C.background }}>
      <TransitionSeries>
        {PLAN.flatMap((s, i) => {
          const Scene = SCENES[s.id];
          const out = [
            <TransitionSeries.Sequence key={s.id} durationInFrames={s.frames}>
              <Scene />
            </TransitionSeries.Sequence>,
          ];
          if (i < PLAN.length - 1) {
            const product = ["signin", "write", "ask"].includes(PLAN[i + 1].id) && ["signin", "write", "ask"].includes(s.id);
            out.push(
              <TransitionSeries.Transition
                key={`${s.id}-t`}
                presentation={product ? slide({ direction: "from-right" }) : fade()}
                timing={linearTiming({ durationInFrames: T })}
              />,
            );
          }
          return out;
        })}
      </TransitionSeries>
      <Music />
      {PLAN.map((s, i) => (
        <Sequence key={s.id} from={s.voiceAt} durationInFrames={Math.ceil(V[s.id].seconds * FPS) + 10} layout="none">
          <Audio src={staticFile(`audio/voice-${s.id}.mp3`)} volume={1} />
        </Sequence>
      ))}
      {PLAN.slice(1).map((s) => (
        <Sequence key={`w${s.id}`} from={s.start - 6} durationInFrames={30} layout="none">
          <Audio src={staticFile("audio/whoosh.wav")} volume={0.22} />
        </Sequence>
      ))}
      {PLAN.filter((s) => CAPTIONED.includes(s.id)).map((s) => (
        <Sequence key={`c${s.id}`} from={s.voiceAt} durationInFrames={Math.ceil(V[s.id].seconds * FPS) + 14}>
          <Caption id={s.id} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}

/** The music, quieter under the voice, faded in and out. */
function Music() {
  const talking = (f: number) => PLAN.some((s) => f >= s.voiceAt - 6 && f <= s.voiceAt + V[s.id].seconds * FPS + 6);
  return (
    <Audio
      src={staticFile("audio/music.wav")}
      volume={(f: number) => {
        const edge = Math.min(interpolate(f, [0, 20], [0, 1], clamp), interpolate(f, [TOTAL - 50, TOTAL], [1, 0], clamp));
        return edge * (talking(f) ? 0.2 : 0.42);
      }}
    />
  );
}

/** The line being said, each word lit as it is spoken: the video works muted. */
function Caption({ id }: { id: LineId }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const v = useVertical();
  const t = frame / fps;
  const words = V[id].words;
  const appear = interpolate(frame, [0, 6], [0, 1], clamp);
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: v ? 170 : 56, pointerEvents: "none" }}>
      <div
        style={{
          fontFamily: SANS,
          fontSize: v ? 44 : 38,
          fontWeight: 500,
          maxWidth: v ? 900 : 1500,
          textAlign: "center",
          padding: "12px 26px",
          borderRadius: 16,
          background: "rgba(23,17,15,0.72)",
          backdropFilter: "blur(8px)",
          opacity: appear,
          lineHeight: 1.3,
        }}
      >
        {words.map((w, i) => (
          <span key={i} style={{ color: t >= w.start ? C.foreground : `${C.foreground}55` }}>
            {w.text}{" "}
          </span>
        ))}
      </div>
    </AbsoluteFill>
  );
}
