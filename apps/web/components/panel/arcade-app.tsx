"use client";

import { Gamepad2, Pause, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { AppBar } from "@/components/panel/app-bar";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { bit, buttonFor, FRAME_MS, HEIGHT, loadRing, loadSlots, saveSlots, WIDTH, type Button, type Ring } from "@/lib/arcade/ring";

type Phase = "playing" | "paused" | "over" | "failed";

const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** RingOS Arcade: Ring games running in this browser. Nothing is sent anywhere; best scores stay in this browser. */
export function ArcadeApp({ bar }: { bar: HTMLElement | null }) {
  const [ring, setRing] = useState<Ring | null>(null);
  const [failed, setFailed] = useState("");
  const [game, setGame] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("paused");
  const [note, setNote] = useState("");
  const [, setBests] = useState(0); // bumped when a best score may have changed

  const canvas = useRef<HTMLCanvasElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const held = useRef(0);
  const pressed = useRef(0);
  const audio = useRef<{ ctx: AudioContext; osc: OscillatorNode | null } | null>(null);

  useEffect(() => {
    loadRing().then(setRing, (error: unknown) => setFailed(error instanceof Error ? error.message : "the games could not load"));
  }, []);

  const beep = useCallback((freq: number, ms: number) => {
    const a = audio.current;
    if (!a) return;
    a.osc?.stop();
    a.osc = null;
    if (freq <= 0 || ms <= 0) return;
    const osc = a.ctx.createOscillator();
    const gain = a.ctx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    gain.gain.value = 0.06;
    osc.connect(gain).connect(a.ctx.destination);
    osc.start();
    osc.stop(a.ctx.currentTime + ms / 1000);
    a.osc = osc;
  }, []);

  const start = useCallback((index: number) => {
    if (!ring) return;
    if (!audio.current && typeof AudioContext !== "undefined") audio.current = { ctx: new AudioContext(), osc: null };
    void audio.current?.ctx.resume();
    ring.start(index);
    held.current = 0;
    pressed.current = 0;
    setGame(index);
    setNote("");
    setPhase("playing");
    requestAnimationFrame(() => area.current?.focus());
  }, [ring]);

  const running = phase === "playing" && bar !== null;

  // The frame loop: one game frame each 1/60 s, whatever the screen's rate.
  useEffect(() => {
    if (!ring || game === null || !running) return;
    const draw = canvas.current?.getContext("2d");
    let last = performance.now();
    let behind = 0;
    let raf = 0;
    const loop = (now: number) => {
      behind = Math.min(behind + now - last, FRAME_MS * 4);
      last = now;
      let shown = false;
      while (behind >= FRAME_MS) {
        behind -= FRAME_MS;
        const result = ring.tick(held.current, pressed.current, now);
        pressed.current = 0;
        const sound = ring.beep();
        if (sound) beep(...sound);
        const saved = ring.saved();
        if (saved) {
          saveSlots(ring.games[game], saved);
          setBests((n) => n + 1);
        }
        if (result !== "frame") {
          beep(0, 0);
          setPhase(result === "done" ? "over" : "failed");
          setNote(result === "stuck" ? "The game stopped answering, so it was stopped." : result === "failed" ? `The game failed: ${ring.error()}` : "");
          return;
        }
        shown = true;
      }
      if (shown && draw) draw.putImageData(new ImageData(ring.picture(), WIDTH, HEIGHT), 0, 0);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      beep(0, 0);
    };
  }, [ring, game, running, beep]);

  // Paused, or not the app shown (leaving it also takes focus, which pauses): the game's clock skips that time.
  const pausedAt = useRef(0);
  useEffect(() => {
    if (!running && pausedAt.current === 0) pausedAt.current = performance.now();
    if (running && pausedAt.current) {
      ring?.paused(performance.now() - pausedAt.current);
      pausedAt.current = 0;
    }
  }, [running, ring]);
  useEffect(() => {
    const hide = () => { if (document.hidden) setPhase((p) => (p === "playing" ? "paused" : p)); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);

  const press = (button: Button, down: boolean) => {
    if (down) {
      held.current |= bit(button);
      pressed.current |= bit(button);
    } else held.current &= ~bit(button);
  };

  const onKey = (event: React.KeyboardEvent, down: boolean) => {
    if (event.code === "Escape" && down) {
      setPhase((p) => (p === "playing" ? "paused" : p));
      return;
    }
    const button = buttonFor(event.code);
    if (!button) return;
    event.preventDefault();
    if (down && phase === "paused") setPhase("playing");
    press(button, down);
  };


  const name = game === null || !ring ? "" : title(ring.games[game]);
  const back = () => { setPhase("paused"); setGame(null); };

  return <section aria-label="RingOS Arcade" className="flex min-h-0 flex-1 flex-col">
    <AppBar
      slot={bar}
      crumbs={game === null ? [{ label: "Arcade" }] : [{ label: "Arcade", onSelect: back }, { label: name }]}
      menu={game === null ? [] : [
        phase === "playing"
          ? { label: "Pause", icon: Pause, onSelect: () => setPhase("paused") }
          : { label: "Resume", icon: Play, onSelect: () => setPhase("playing"), disabled: phase !== "paused" },
        { label: "Start again", icon: RotateCcw, onSelect: () => start(game) },
      ]}
    />
    {game === null ? <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted-foreground">Small games written in Ring for RingOS, running in this browser. Free, nothing to install, and your best scores stay on this device.</p>
        {failed ? <p className="text-sm text-destructive">{failed}</p> : null}
        {!ring && !failed ? <p className="text-sm text-muted-foreground">Loading the games…</p> : null}
        <div className="grid grid-cols-2 gap-2 @md:grid-cols-3">
          {ring?.games.map((g, i) => {
            const best = loadSlots(g)[0];
            return <button key={g} type="button" onClick={() => start(i)} className="flex min-h-16 flex-col items-start gap-1 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:bg-muted">
              <span className="flex items-center gap-2 text-sm font-semibold"><Gamepad2 aria-hidden="true" className="size-4 text-muted-foreground" />{title(g)}</span>
              <span className="text-xs text-muted-foreground">{best > 0 ? `Best ${best}` : "Not played here yet"}</span>
            </button>;
          })}
        </div>
        <p className="text-xs text-muted-foreground">Arrows move · A, Z or Space is A · S, X or Shift is B · Enter starts · Esc pauses</p>
      </div>
    </ScrollArea>
    : <div className="flex min-h-0 flex-1 flex-col items-center gap-3 p-3">
      <div
        ref={area}
        tabIndex={0}
        role="application"
        aria-label={`${name}: use the arrow keys, A, B and Enter`}
        onKeyDown={(event) => onKey(event, true)}
        onKeyUp={(event) => onKey(event, false)}
        onBlur={(event) => {
          if (event.relatedTarget instanceof Element && event.relatedTarget.closest("[data-pad]")) return;
          held.current = 0; setPhase((p) => (p === "playing" ? "paused" : p)); }}
        className="relative w-full max-w-[960px] overflow-hidden rounded-lg bg-black outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ aspectRatio: `${WIDTH} / ${HEIGHT}` }}
      >
        <canvas ref={canvas} width={WIDTH} height={HEIGHT} className="size-full" style={{ imageRendering: "pixelated" }} />
        {phase !== "playing" ? <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-4 text-center text-white">
          <p className="text-sm">{phase === "paused" ? "Paused" : phase === "over" ? "Game over" : note}</p>
          {phase === "over" && ring && game !== null ? <p className="text-xs text-white/70">Best {String(loadSlots(ring.games[game])[0])}</p> : null}
          <div className="flex gap-2">
            {phase === "paused"
              ? <button type="button" className="min-h-10 rounded-lg bg-white px-4 text-sm font-semibold text-black" onClick={() => { setPhase("playing"); area.current?.focus(); }}>Resume</button>
              : <button type="button" className="min-h-10 rounded-lg bg-white px-4 text-sm font-semibold text-black" onClick={() => start(game)}>Play again</button>}
            <button type="button" className="min-h-10 rounded-lg border border-white/40 px-4 text-sm text-white" onClick={back}>All games</button>
          </div>
        </div> : null}
      </div>
      {/* Buttons for touch screens; a keyboard does not need them. */}
      <div data-pad className="hidden w-full max-w-md select-none items-center justify-between gap-4 pointer-coarse:flex" style={{ touchAction: "none" }}>
        <div className="grid grid-cols-3 gap-1">
          <span />
          <TouchButton label="Up" button="up" press={press}>▲</TouchButton>
          <span />
          <TouchButton label="Left" button="left" press={press}>◀</TouchButton>
          <TouchButton label="Down" button="down" press={press}>▼</TouchButton>
          <TouchButton label="Right" button="right" press={press}>▶</TouchButton>
        </div>
        <TouchButton label="Start" button="start" press={press}>Start</TouchButton>
        <div className="flex gap-2">
          <TouchButton label="B" button="b" press={press}>B</TouchButton>
          <TouchButton label="A" button="a" press={press}>A</TouchButton>
        </div>
      </div>
      {note && phase !== "failed" ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>}
  </section>;
}

function TouchButton({ label, button, press, children }: { label: string; button: Button; press: (button: Button, down: boolean) => void; children: React.ReactNode }) {
  const up = () => press(button, false);
  return <button
    type="button"
    tabIndex={-1}
    aria-label={label}
    onMouseDown={(event) => event.preventDefault()}
    onPointerDown={(event) => { event.preventDefault(); press(button, true); }}
    onPointerUp={up}
    onPointerLeave={up}
    onPointerCancel={up}
    className="flex size-12 items-center justify-center rounded-xl bg-muted text-sm font-semibold active:bg-accent active:text-accent-foreground"
  >
    {children}
  </button>;
}
