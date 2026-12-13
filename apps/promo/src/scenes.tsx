import { Check, Copy, Link2, MoreHorizontal, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { AbsoluteFill, Audio, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

import {
  AccentButton,
  Backdrop,
  C,
  clamp,
  Cursor,
  Logo,
  Mark,
  MONO,
  OutlineButton,
  Rise,
  SANS,
  Stars,
  Typed,
  typedFrames,
  useIn,
  useVertical,
  Window,
} from "./ui";

const sfx = (name: string, at: number, volume = 0.5) => (
  <Sequence key={`${name}${at}`} from={Math.max(0, Math.round(at))} durationInFrames={60} layout="none">
    <Audio src={staticFile(`audio/${name}.wav`)} volume={volume} />
  </Sequence>
);

/** Where the product window sits, so the cursor can find what is inside it. */
function useStage() {
  const v = useVertical();
  const w = v ? 960 : 1280;
  const h = v ? 980 : 760;
  const x = v ? 60 : 320;
  const y = v ? 400 : 100;
  return { v, w, h, x, y, top: y + 52, inner: h - 52 };
}

function Scene({ children, hue }: { children: ReactNode; hue?: number }) {
  return (
    <AbsoluteFill style={{ fontFamily: SANS, color: C.foreground }}>
      <Backdrop hue={hue} />
      {children}
    </AbsoluteFill>
  );
}

/** The product window, rising a little as the scene opens. */
function Stage({ url, children }: { url: string; children: ReactNode }) {
  const s = useStage();
  const p = useIn(0);
  return (
    <div style={{ position: "absolute", left: s.x, top: s.y, transform: `translateY(${(1 - p) * 30}px) scale(${0.97 + p * 0.03})`, opacity: p }}>
      <Window url={url} width={s.w} height={s.h}>
        {children}
      </Window>
    </div>
  );
}

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 20px",
        borderRadius: 99,
        background: C.highlightBg,
        color: C.highlightFg,
        fontSize: 24,
        fontWeight: 500,
      }}
    >
      {children}
    </div>
  );
}

// 1. Most star ratings are just noise.
const NOISE = ["★★★★★", "4.9 (12,408)", "Best ever!!!", "Sponsored", "★★★★★", "Top rated", "5.0", "Amazing!!", "★★★★☆", "Paid partner", "10/10", "★★★★★", "Must try!!!", "4.8"];

export function Hook() {
  const frame = useCurrentFrame();
  const v = useVertical();
  const { width, height } = useVideoConfig();
  const words = ["Most", "star", "ratings", "are", "just", "noise."];
  return (
    <Scene>
      {NOISE.map((chip, i) => {
        const angle = (i / NOISE.length) * Math.PI * 2 + i;
        const r = (v ? 380 : 520) + (i % 3) * 90;
        const drift = frame * 0.6;
        const x = width / 2 + Math.cos(angle + frame / 240) * r * (v ? 0.9 : 1.2) - 90;
        const y = height / 2 + Math.sin(angle + frame / 240) * r * (v ? 1.4 : 0.6) - 30 - drift * (i % 2 ? 0.3 : -0.3);
        const appear = interpolate(frame, [i * 2, i * 2 + 12], [0, 1], clamp);
        const fade = interpolate(frame, [45, 80], [1, 0.35], clamp);
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x,
              top: y,
              padding: "12px 22px",
              borderRadius: 14,
              background: C.card,
              border: `1px solid ${C.border}`,
              fontSize: 26,
              color: chip.includes("★") ? C.accent : C.muted,
              opacity: appear * fade * 0.85,
              filter: `blur(${interpolate(frame, [45, 80], [0, 3], clamp)}px) saturate(${fade})`,
              transform: `rotate(${((i % 5) - 2) * 3}deg) translateX(${Math.sin(frame / 3 + i) * interpolate(frame, [20, 60], [0, 2], clamp)}px)`,
            }}
          >
            {chip}
          </div>
        );
      })}
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", padding: 80 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "0 0.28em", maxWidth: v ? 900 : 1500, fontSize: v ? 120 : 132, fontWeight: 600, letterSpacing: "-0.045em", lineHeight: 1.02, textAlign: "center" }}>
          {words.map((w, i) => (
            <Rise key={w} delay={6 + i * 5} distance={50}>
              <span style={{ color: w === "noise." ? C.accent : C.foreground }}>{w}</span>
            </Rise>
          ))}
        </div>
      </AbsoluteFill>
    </Scene>
  );
}

// 2. On Taraspace, every review comes from a real member.
export function Real() {
  const v = useVertical();
  const p = useIn(4);
  return (
    <Scene hue={0.6}>
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 44, padding: 80, textAlign: "center" }}>
        <div style={{ transform: `scale(${0.6 + p * 0.4}) rotate(${(1 - p) * -20}deg)`, opacity: p }}>
          <Mark size={v ? 170 : 150} />
        </div>
        <Rise delay={12}>
          <div style={{ fontSize: v ? 104 : 110, fontWeight: 600, letterSpacing: "-0.045em", lineHeight: 1.02 }}>
            Real members.
            <br />
            <span style={{ color: C.accent }}>Honest reviews.</span>
          </div>
        </Rise>
        <Rise delay={26}>
          <Eyebrow>
            <Sparkles size={24} /> New on TaraSpace: Reviews
          </Eyebrow>
        </Rise>
      </AbsoluteFill>
    </Scene>
  );
}

// 3. Sign in with Google. One tap, and you're in.
export function SignIn() {
  const frame = useCurrentFrame();
  const s = useStage();
  const click = 52;
  const gone = interpolate(frame, [click + 4, click + 12], [0, 1], clamp);
  const done = interpolate(frame, [click + 12, click + 22], [0, 1], clamp);
  const pressed = interpolate(frame, [click - 2, click, click + 8], [0, 1, 0], clamp);
  const colW = s.v ? 640 : 520;
  const btnY = s.inner / 2 + 20;
  const btn = { x: s.x + s.w / 2, y: s.top + btnY + 32 };
  const welcome = useIn(click + 18);
  return (
    <Scene>
      <Stage url={gone < 0.5 ? "taraspace.space/login" : "taraspace.space/chat"}>
        <div style={{ position: "absolute", left: 28, top: 24 }}>
          <Logo size={34} />
        </div>
        <div style={{ position: "absolute", inset: 0, opacity: 1 - gone, transform: `translateY(${-gone * 20}px)` }}>
          <div style={{ position: "absolute", left: (s.w - colW) / 2, width: colW, top: btnY - 150 }}>
            <div style={{ fontSize: s.v ? 64 : 56, fontWeight: 500, letterSpacing: "-0.045em", lineHeight: 1.08 }}>Sign in to Tara</div>
          </div>
          <div style={{ position: "absolute", left: (s.w - colW) / 2, width: colW, top: btnY }}>
            <AccentButton pressed={pressed} style={{ height: 64, fontSize: 22 }}>
              <GoogleG /> Continue with Google
            </AccentButton>
          </div>
        </div>
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 28, opacity: done }}>
          <div
            style={{
              width: 96,
              height: 96,
              borderRadius: 99,
              background: C.accent,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `scale(${0.5 + welcome * 0.5})`,
            }}
          >
            <Check size={54} color={C.accentFg} strokeWidth={3} />
          </div>
          <div style={{ fontSize: 56, fontWeight: 500, letterSpacing: "-0.04em" }}>You're in.</div>
          <Rise delay={click + 30}>
            <div
              style={{
                width: s.v ? 760 : 720,
                height: 72,
                borderRadius: 18,
                border: `1px solid ${C.border}`,
                background: C.card,
                display: "flex",
                alignItems: "center",
                padding: "0 26px",
                fontSize: 22,
                color: C.muted,
              }}
            >
              Message Tara…
            </div>
          </Rise>
        </div>
      </Stage>
      <Cursor path={[[8, btn.x + 260, btn.y + 260], [click - 4, btn.x + 40, btn.y + 6]]} clicks={[click]} />
      {sfx("click", click, 0.7)}
      {sfx("ding", click + 14, 0.35)}
    </Scene>
  );
}

function GoogleG() {
  return (
    <svg width="24" height="24" viewBox="0 0 48 48">
      <path fill={C.accentFg} d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

function AppBar({ path }: { path: string[] }) {
  return (
    <div style={{ height: 64, borderBottom: `1px solid ${C.border}`, display: "flex", alignItems: "center", padding: "0 28px", gap: 12, fontSize: 21 }}>
      {path.map((p, i) => (
        <span key={p} style={{ color: i === path.length - 1 ? C.foreground : C.muted, fontWeight: i === path.length - 1 ? 500 : 400 }}>
          {i ? <span style={{ color: C.input, marginRight: 12 }}>/</span> : null}
          {p}
        </span>
      ))}
      <div style={{ flex: 1 }} />
      <MoreHorizontal size={26} color={C.muted} />
    </div>
  );
}

function Field({ label, children, top, left, width }: { label: string; children: ReactNode; top: number; left: number; width: number }) {
  return (
    <div style={{ position: "absolute", top, left, width }}>
      <div style={{ fontSize: 18, color: C.muted, marginBottom: 10 }}>{label}</div>
      {children}
    </div>
  );
}

const inputStyle = {
  minHeight: 56,
  borderRadius: 12,
  border: `1px solid ${C.input}`,
  background: C.card,
  padding: "14px 18px",
  fontSize: 22,
  lineHeight: 1.45,
};

export const REVIEW = {
  kind: "Food",
  name: "Lantern Noodle Bar",
  place: "Chiang Mai",
  stars: 4,
  title: "Worth the queue",
  body: "Rich broth, and the hand-pulled noodles are even better. Go before seven; it fills up fast.",
};

// 4. Pick a place, give it stars, and say what you honestly think.
export function Write() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = useStage();
  const formW = s.v ? 840 : 900;
  const left = (s.w - formW) / 2;
  const starsTop = s.v ? 330 : 214;
  const starClicks = [62, 70, 78, 86];
  const value = starClicks.reduce((n, c) => n + interpolate(frame, [c, c + 4], [0, 1], clamp), 0);
  const pop = starClicks.map((c) => interpolate(frame, [c, c + 3, c + 10], [0, 1, 0], clamp));
  const star = (i: number) => ({ x: s.x + left + 18 + i * 40, y: s.top + 64 + starsTop + 50 });
  const nameAt = 12;
  const placeAt = 34;
  const bodyAt = 96;
  return (
    <Scene>
      <Stage url="taraspace.space/chat · Orbit › Reviews">
        <AppBar path={["Reviews", "New review"]} />
        <div style={{ position: "relative", flex: 1 }}>
          <Field label="What is it?" top={28} left={left} width={formW}>
            <div style={{ display: "flex", gap: 12 }}>
              {["Place", "Food", "Product", "App"].map((k) => (
                <div
                  key={k}
                  style={{
                    padding: "10px 20px",
                    borderRadius: 99,
                    fontSize: 20,
                    border: `1px solid ${k === REVIEW.kind ? C.accent : C.border}`,
                    background: k === REVIEW.kind ? C.highlightBg : "transparent",
                    color: k === REVIEW.kind ? C.highlightFg : C.muted,
                  }}
                >
                  {k}
                </div>
              ))}
            </div>
          </Field>
          <Field label="Name" top={124} left={left} width={s.v ? formW : formW * 0.6 - 12}>
            <div style={inputStyle}>
              <Typed text={REVIEW.name} from={nameAt} cps={34} caret={frame < placeAt} />
            </div>
          </Field>
          <Field label="Where" top={s.v ? 228 : 124} left={s.v ? left : left + formW * 0.6 + 12} width={s.v ? formW : formW * 0.4 - 12}>
            <div style={inputStyle}>
              <Typed text={REVIEW.place} from={placeAt} cps={34} caret={frame >= placeAt && frame < starClicks[0]} />
            </div>
          </Field>
          <Field label="Stars" top={starsTop + 10} left={left} width={formW}>
            <Stars value={value} size={36} pop={pop} />
          </Field>
          <Field label="Your review" top={starsTop + 104} left={left} width={formW}>
            <div style={{ ...inputStyle, minHeight: s.v ? 200 : 150 }}>
              <Typed text={REVIEW.body} from={bodyAt} cps={44} caret={frame >= bodyAt} />
            </div>
          </Field>
        </div>
      </Stage>
      <Cursor
        path={[
          [40, star(0).x + 300, star(0).y + 160],
          [58, star(0).x, star(0).y],
          [66, star(1).x, star(1).y],
          [74, star(2).x, star(2).y],
          [82, star(3).x, star(3).y],
          [100, star(3).x + 160, star(3).y + 220],
        ]}
        clicks={starClicks}
      />
      {starClicks.map((c) => sfx("click", c, 0.5))}
      {[...typedFrames(REVIEW.name, nameAt, fps, 34, 2), ...typedFrames(REVIEW.place, placeAt, fps, 34, 2), ...typedFrames(REVIEW.body, bodyAt, fps, 44, 3)].map((f) => sfx("key", f, 0.35))}
    </Scene>
  );
}

// 5. Tara asks before anything goes public.
export function Ask() {
  const frame = useCurrentFrame();
  const s = useStage();
  const click = 62;
  const yes = interpolate(frame, [click + 4, click + 14], [0, 1], clamp);
  const colW = s.v ? 860 : 900;
  const left = (s.w - colW) / 2;
  const cardTop = 190;
  const btnY = cardTop + (s.v ? 330 : 300);
  const yesBtn = { x: s.x + left + 36 + 90, y: s.top + btnY + 28 };
  const pressed = interpolate(frame, [click - 2, click, click + 8], [0, 1, 0], clamp);
  return (
    <Scene>
      <Stage url="taraspace.space/chat">
        <div style={{ position: "absolute", left, width: colW, top: 40 }}>
          <Rise delay={4}>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <div style={{ background: C.secondary, border: `1px solid ${C.border}`, borderRadius: 20, padding: "16px 22px", fontSize: 22, maxWidth: 620 }}>
                Post my review of Lantern Noodle Bar
              </div>
            </div>
          </Rise>
        </div>
        <div style={{ position: "absolute", left, width: colW, top: cardTop - 50 }}>
          <Rise delay={14}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 20, color: C.muted, marginBottom: 14 }}>
              <Mark size={28} /> Tara wants to post this review. Is that OK?
            </div>
          </Rise>
        </div>
        <div style={{ position: "absolute", left, width: colW, top: cardTop }}>
          <Rise delay={20}>
            <div style={{ borderRadius: 18, border: `1px solid ${yes ? C.accent : C.border}`, background: C.card, padding: 32, position: "relative", height: s.v ? 420 : 390 }}>
              <div style={{ fontSize: 19, color: C.muted }}>
                {REVIEW.name} · {REVIEW.place}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                <div style={{ fontSize: 32, fontWeight: 500 }}>{REVIEW.title}</div>
                <Stars value={REVIEW.stars} size={30} />
              </div>
              <div style={{ fontSize: 21, color: `${C.foreground}cc`, marginTop: 14, lineHeight: 1.5 }}>{REVIEW.body}</div>
              <div style={{ fontSize: 18, color: C.muted, marginTop: 16 }}>Posted with your first name · you can take it down any time</div>
              <div style={{ position: "absolute", left: 36, top: btnY - cardTop, display: "flex", gap: 14, opacity: 1 - yes }}>
                <AccentButton pressed={pressed} style={{ width: 180 }}>
                  Yes, post
                </AccentButton>
                <OutlineButton>Not now</OutlineButton>
              </div>
              <div
                style={{
                  position: "absolute",
                  left: 36,
                  top: btnY - cardTop,
                  height: 56,
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  fontSize: 22,
                  color: C.accent,
                  opacity: yes,
                  transform: `translateY(${(1 - yes) * 10}px)`,
                }}
              >
                <Check size={28} strokeWidth={3} /> Posted. Members can read it now.
              </div>
            </div>
          </Rise>
        </div>
      </Stage>
      <Cursor path={[[24, yesBtn.x + 320, yesBtn.y + 200], [click - 4, yesBtn.x, yesBtn.y]]} clicks={[click]} />
      {sfx("click", click, 0.7)}
      {sfx("ding", click + 6, 0.45)}
    </Scene>
  );
}

function ReviewCard({ title, item, place, stars, body, author, date, scale = 1 }: { title: string; item: string; place: string; stars: number; body: string; author: string; date: string; scale?: number }) {
  const k = scale;
  return (
    <div style={{ borderRadius: 12 * k, border: `1px solid ${C.border}`, background: C.card, padding: 20 * k, width: 640 * k, boxShadow: "0 30px 80px rgba(0,0,0,0.45)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 * k }}>
        <div>
          <div style={{ fontSize: 14 * k, color: C.muted }}>
            {item} · {place}
          </div>
          <div style={{ fontSize: 18 * k, fontWeight: 500, marginTop: 4 * k }}>{title}</div>
        </div>
        <Stars value={stars} size={18 * k} />
      </div>
      <div style={{ fontSize: 14 * k, lineHeight: 1.6, color: `${C.foreground}cc`, marginTop: 12 * k }}>{body}</div>
      <div style={{ fontSize: 12 * k, color: C.muted, marginTop: 16 * k }}>
        {author} · {date}
      </div>
    </div>
  );
}

// 6. Every review gets its own link to share.
export function Share() {
  const frame = useCurrentFrame();
  const v = useVertical();
  const k = v ? 1.4 : 1.5;
  const copied = 70;
  const isCopied = frame >= copied;
  const back = useIn(0);
  const front = useIn(8);
  const link = useIn(24);
  return (
    <Scene hue={0.3}>
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 56 }}>
        <div style={{ position: "relative" }}>
          <div style={{ position: "absolute", inset: 0, transform: `translate(${-70 * back}px, ${-120 * back}px) rotate(${-4 * back}deg) scale(0.92)`, opacity: 0.4 * back }}>
            <ReviewCard scale={k} item="Riverside Market" place="Luang Prabang" title="Go early for the fruit" stars={5} body="Best mango sticky rice of the trip, and the coffee stall at the end is a gem." author="Anonymous" date="Dec 11, 2026" />
          </div>
          <div style={{ position: "absolute", inset: 0, transform: `translate(${70 * back}px, ${-64 * back}px) rotate(${3 * back}deg) scale(0.96)`, opacity: 0.6 * back }}>
            <ReviewCard scale={k} item="Paperback Corner" place="Penang" title="Quiet, kind, well kept" stars={4} body="Small shelves but chosen with care. They let you read on the window seat." author="Lin" date="Dec 12, 2026" />
          </div>
          <div style={{ position: "relative", transform: `translateY(${(1 - front) * 60}px)`, opacity: front }}>
            <ReviewCard scale={k} item={REVIEW.name} place={REVIEW.place} title={REVIEW.title} stars={REVIEW.stars} body={REVIEW.body} author="May" date="Dec 13, 2026" />
          </div>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 16,
            padding: "14px 16px 14px 24px",
            borderRadius: 99,
            border: `1px solid ${isCopied ? C.accent : C.border}`,
            background: C.card,
            fontFamily: MONO,
            fontSize: v ? 26 : 28,
            opacity: link,
            transform: `translateY(${(1 - link) * 30}px)`,
          }}
        >
          <Link2 size={28} color={C.accent} />
          <span>
            taraspace.space/review/<span style={{ color: C.accent }}>lantern-noodle</span>
          </span>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 18px",
              borderRadius: 99,
              background: isCopied ? C.accent : C.secondary,
              color: isCopied ? C.accentFg : C.foreground,
              fontFamily: SANS,
              fontSize: 20,
              fontWeight: 500,
            }}
          >
            {isCopied ? <Check size={20} strokeWidth={3} /> : <Copy size={20} />}
            {isCopied ? "Copied" : "Copy"}
          </div>
        </div>
      </AbsoluteFill>
      {sfx("click", copied, 0.6)}
    </Scene>
  );
}

// 7. Reviews launch today. Every member gets $15 of credit until January first.
export function Offer() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const v = useVertical();
  const count = Math.round(interpolate(frame, [20, 20 + fps * 1.2], [0, 15], { ...clamp, easing: (t) => 1 - (1 - t) ** 3 }));
  const glow = interpolate(frame, [20 + fps * 1.2, 20 + fps * 1.6], [0, 1], clamp);
  return (
    <Scene hue={1}>
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", textAlign: "center", padding: 80 }}>
        <Rise delay={0}>
          <Eyebrow>Reviews launch today</Eyebrow>
        </Rise>
        <Rise delay={10} distance={60}>
          <div
            style={{
              fontSize: v ? 300 : 320,
              fontWeight: 600,
              letterSpacing: "-0.06em",
              lineHeight: 1,
              marginTop: 36,
              fontVariantNumeric: "tabular-nums",
              color: C.accent,
              textShadow: `0 0 ${80 * glow}px rgba(240,162,114,${0.5 * glow})`,
            }}
          >
            ${count}
          </div>
        </Rise>
        <Rise delay={30}>
          <div style={{ fontSize: v ? 60 : 64, fontWeight: 500, letterSpacing: "-0.035em", marginTop: 8 }}>of credit for every member</div>
        </Rise>
        <Rise delay={44}>
          <div style={{ fontSize: v ? 34 : 36, color: C.muted, marginTop: 22 }}>Try everything on TaraSpace, on us, until January 1, 2027.</div>
        </Rise>
      </AbsoluteFill>
      {sfx("ding", 20 + fps * 1.2, 0.4)}
    </Scene>
  );
}

// 8. Taraspace dot space. See you there.
export function Cta() {
  const v = useVertical();
  const p = useIn(2);
  return (
    <Scene hue={0.5}>
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 40, textAlign: "center" }}>
        <div style={{ transform: `scale(${0.7 + p * 0.3})`, opacity: p }}>
          <Mark size={v ? 200 : 170} />
        </div>
        <Rise delay={10}>
          <div style={{ fontSize: v ? 112 : 128, fontWeight: 600, letterSpacing: "-0.05em", lineHeight: 1 }}>taraspace.space</div>
        </Rise>
        <Rise delay={22}>
          <AccentButton style={{ height: 76, fontSize: 28, padding: "0 40px", borderRadius: 16 }}>
            <GoogleG /> Continue with Google
          </AccentButton>
        </Rise>
        <Rise delay={32}>
          <div style={{ fontSize: 26, color: C.muted }}>Reviews are live. $15 credit until January 1, 2027.</div>
        </Rise>
      </AbsoluteFill>
    </Scene>
  );
}
