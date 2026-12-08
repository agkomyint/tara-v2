'use client';

import Link from "next/link";
import { useRef, useState } from "react";

type LogEntry = { time: string; kind: string; detail: string };

type Rhythm = {
  events: number;
  mean: number;
  sd: number;
  cv: number;
  min: number;
  dwellAvg: number | null;
  trustedPct: number | null;
  untrusted: number;
  corrections: number;
};

const SAMPLE_TYPED =
  "The tram was late again, so I walked the long way past the market. ";
const SAMPLE_PASTED =
  "Copy-paste detection in this demo is behavioral: it watches how text entered the box (keystrokes vs paste/drop events), not what the words mean. It cannot tell you whether pasted text was AI-written.";

function now() {
  return new Date().toLocaleTimeString();
}

/** Find what changed between old and new text via common prefix/suffix. */
function diffRanges(oldS: string, newS: string) {
  let pre = 0;
  const maxPre = Math.min(oldS.length, newS.length);
  while (pre < maxPre && oldS[pre] === newS[pre]) pre++;
  let suf = 0;
  while (
    suf < oldS.length - pre &&
    suf < newS.length - pre &&
    oldS[oldS.length - 1 - suf] === newS[newS.length - 1 - suf]
  ) {
    suf++;
  }
  return {
    start: pre,
    removed: oldS.length - pre - suf,
    inserted: newS.slice(pre, newS.length - suf),
  };
}

/** Human-like gap in ms: fast bursts inside words, slower after spaces, rare long pauses. */
function humanGap(afterSpace: boolean) {
  let gap = 50 + Math.random() * 90;
  if (afterSpace) gap += 60 + Math.random() * 120;
  if (Math.random() < 0.06) gap += 300 + Math.random() * 500;
  return gap;
}

export default function DetectPage() {
  const [value, setValue] = useState("");
  const [typed, setTyped] = useState(0);
  const [pasted, setPasted] = useState(0);
  const [keystrokes, setKeystrokes] = useState(0);
  const [pasteCount, setPasteCount] = useState(0);
  const [dropCount, setDropCount] = useState(0);
  const [wpm, setWpm] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [simulating, setSimulating] = useState<null | string>(null);
  const [rhythm, setRhythm] = useState<Rhythm>({
    events: 0,
    mean: 0,
    sd: 0,
    cv: 0,
    min: 0,
    dwellAvg: null,
    trustedPct: null,
    untrusted: 0,
    corrections: 0,
  });
  const [gapsView, setGapsView] = useState<number[]>([]);

  // true = typed by a keystroke, false = arrived via paste/drop/button.
  const marks = useRef<boolean[]>([]);
  const armed = useRef<null | "paste" | "drop">(null);
  const startAt = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  // Rhythm signals.
  const gaps = useRef<number[]>([]);
  const lastInsertAt = useRef<number | null>(null);
  const trust = useRef({ trusted: 0, total: 0 });
  const dwells = useRef<number[]>([]);
  const pendingDown = useRef(new Map<string, number>());
  const corrections = useRef(0);

  function pushLog(kind: string, detail: string) {
    setLog((prev) => [{ time: now(), kind, detail }, ...prev].slice(0, 30));
  }

  function refreshMarks(next: boolean[]) {
    marks.current = next;
    const t = next.filter(Boolean).length;
    setTyped(t);
    setPasted(next.length - t);
  }

  function recomputeRhythm() {
    const g = gaps.current.slice(-100);
    const n = g.length;
    const mean = n === 0 ? 0 : g.reduce((a, b) => a + b, 0) / n;
    const variance = n === 0 ? 0 : g.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
    const sd = Math.sqrt(variance);
    const dwellAvg =
      dwells.current.length === 0
        ? null
        : dwells.current.reduce((a, b) => a + b, 0) / dwells.current.length;
    setRhythm({
      events: n,
      mean,
      sd,
      cv: mean === 0 ? 0 : sd / mean,
      min: n === 0 ? 0 : Math.min(...g),
      dwellAvg,
      trustedPct: trust.current.total === 0 ? null : (trust.current.trusted / trust.current.total) * 100,
      untrusted: trust.current.total - trust.current.trusted,
      corrections: corrections.current,
    });
    setGapsView(g.slice(-40));
  }

  function recordTypedInsertion(count: number, at: number) {
    if (count <= 0) return;
    const prev = lastInsertAt.current;
    if (prev !== null) {
      gaps.current.push(at - prev);
      if (gaps.current.length > 200) gaps.current.shift();
    }
    lastInsertAt.current = at;
    recomputeRhythm();
  }

  function touchClock() {
    const at = Date.now();
    if (startAt.current === null) startAt.current = at;
    const mins = (at - startAt.current) / 60000;
    if (mins > 0.02) {
      const t = marks.current.filter(Boolean).length;
      setWpm(Math.round(t / 5 / mins));
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const text = e.clipboardData?.getData("text") ?? "";
    armed.current = "paste";
    setPasteCount((n) => n + 1);
    pushLog("paste", `Pasted ${text.length} chars: “${text.slice(0, 60)}${text.length > 60 ? "…" : ""}”`);
  }

  function handleDrop(e: React.DragEvent<HTMLTextAreaElement>) {
    const text = e.dataTransfer?.getData("text") ?? "";
    armed.current = "drop";
    setDropCount((n) => n + 1);
    pushLog("drop", `Dropped ${text.length} chars into the box`);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter") {
      setKeystrokes((n) => n + 1);
      trust.current.total++;
      if (e.isTrusted) trust.current.trusted++;
      else pushLog("untrusted", `Untrusted key event: “${e.key}” (isTrusted=false — injected by script)`);
      pendingDown.current.set(e.code, Date.now());
      if (e.key === "Backspace" || e.key === "Delete") corrections.current++;
      recomputeRhythm();
    }
  }

  function handleKeyUp(e: React.KeyboardEvent) {
    const down = pendingDown.current.get(e.code);
    if (down !== undefined) {
      dwells.current.push(Date.now() - down);
      if (dwells.current.length > 200) dwells.current.shift();
      pendingDown.current.delete(e.code);
      recomputeRhythm();
    }
  }

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = e.target.value;
    const prev = value;
    const { start, removed, inserted } = diffRanges(prev, next);
    const inputType = (e.nativeEvent as InputEvent).inputType ?? "";
    const viaPaste =
      armed.current === "paste" || inputType === "insertFromPaste" || inputType === "insertFromDrop";
    const viaDrop = armed.current === "drop";
    armed.current = null;

    const nextMarks = [...marks.current];
    nextMarks.splice(start, removed);
    const isTyped = !viaPaste && !viaDrop;
    nextMarks.splice(start, 0, ...Array(inserted.length).fill(isTyped));
    setValue(next);
    refreshMarks(nextMarks);
    if (isTyped) recordTypedInsertion(inserted.length, Date.now());
    touchClock();
  }

  /** Fire fake key events (untrusted by definition) so the detector can catch the simulator. */
  function fakeKey(ch: string) {
    const el = boxRef.current;
    if (!el) return;
    const init = { key: ch, code: `Key${ch.toUpperCase()}`, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent("keydown", init));
    el.dispatchEvent(new KeyboardEvent("keyup", init));
  }

  function tickInsert(ch: string) {
    fakeKey(ch);
    setValue((prev) => {
      refreshMarks([...marks.current, true]);
      return prev + ch;
    });
    setKeystrokes((n) => n + 1);
    recordTypedInsertion(1, Date.now());
    touchClock();
  }

  function stopSim(label: string) {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setSimulating(null);
    pushLog("simulate", `Stopped ${label}`);
  }

  /** Naive bot: perfectly even 45 ms rhythm. */
  function simulateNaive() {
    if (simulating) return;
    setSimulating("naive");
    pushLog("simulate", "Naive bot: one char every 45 ms, dispatched key events (untrusted)");
    let i = 0;
    const step = () => {
      if (i >= SAMPLE_TYPED.length) {
        setSimulating(null);
        timer.current = null;
        pushLog("simulate", "Naive bot finished");
        return;
      }
      tickInsert(SAMPLE_TYPED[i]);
      i++;
      timer.current = setTimeout(step, 45);
    };
    step();
  }

  /** Sneaky bot: human-like timing, pauses, even a typo it corrects. Still script-injected. */
  function simulateHumanized() {
    if (simulating) return;
    setSimulating("humanized");
    pushLog(
      "simulate",
      "Humanized bot: jittered rhythm, pauses, a typo+backspace — but key events still untrusted",
    );
    let i = 0;
    const typoAt = Math.floor(SAMPLE_TYPED.length * 0.6);
    let typoDone = false;
    const step = () => {
      if (i >= SAMPLE_TYPED.length) {
        setSimulating(null);
        timer.current = null;
        pushLog("simulate", "Humanized bot finished");
        return;
      }
      if (i === typoAt && !typoDone) {
        typoDone = true;
        tickInsert("x");
        timer.current = setTimeout(() => {
          fakeKey("Backspace");
          corrections.current++;
          setValue((prev) => {
            const nextMarks = [...marks.current];
            nextMarks.pop();
            refreshMarks(nextMarks);
            return prev.slice(0, -1);
          });
          setKeystrokes((n) => n + 1);
          recomputeRhythm();
          timer.current = setTimeout(step, humanGap(false));
        }, 140);
        return;
      }
      const ch = SAMPLE_TYPED[i];
      i++;
      tickInsert(ch);
      timer.current = setTimeout(step, humanGap(ch === " "));
    };
    step();
  }

  function insertPastedSample() {
    setValue((prev) => {
      refreshMarks([...marks.current, ...Array(SAMPLE_PASTED.length).fill(false)]);
      return prev + SAMPLE_PASTED;
    });
    setPasteCount((n) => n + 1);
    touchClock();
    pushLog("button-paste", `Pasted ${SAMPLE_PASTED.length} chars via button`);
  }

  function clear() {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setSimulating(null);
    setValue("");
    marks.current = [];
    gaps.current = [];
    dwells.current = [];
    lastInsertAt.current = null;
    trust.current = { trusted: 0, total: 0 };
    corrections.current = 0;
    pendingDown.current.clear();
    setTyped(0);
    setPasted(0);
    setKeystrokes(0);
    setPasteCount(0);
    setDropCount(0);
    setWpm(0);
    startAt.current = null;
    setLog([]);
    setGapsView([]);
    setRhythm({
      events: 0,
      mean: 0,
      sd: 0,
      cv: 0,
      min: 0,
      dwellAvg: null,
      trustedPct: null,
      untrusted: 0,
      corrections: 0,
    });
  }

  const total = typed + pasted;
  const humanPct = total === 0 ? 0 : Math.round((typed / total) * 100);
  const provenanceVerdict =
    total === 0
      ? "Type or paste something to get a reading."
      : humanPct >= 90
        ? "Likely human-written — almost everything was typed."
        : humanPct >= 60
          ? "Mixed — some typing, some pasting."
          : "Mostly pasted — little was typed by hand.";

  const rhythmVerdict =
    rhythm.untrusted > 0
      ? "Scripted keystrokes detected — some key events were injected by code (isTrusted=false), not a keyboard."
      : rhythm.events >= 15 && rhythm.cv < 0.12
        ? "Metronome rhythm — gaps between keystrokes are suspiciously even. Likely automated."
        : rhythm.events >= 15 && (rhythm.cv > 0.4 || rhythm.corrections > 0)
          ? "Human-like rhythm — uneven bursts, pauses, corrections."
          : "Not enough typing yet to judge rhythm (need ~15+ typed chars).";

  const maxGap = Math.max(1, ...gapsView);

  return (
    <main style={{ maxWidth: "56rem", textAlign: "left" }}>
      <p>
        <Link href="/">← mini</Link> · <Link href="/lab">behavior lab — train a model →</Link>
      </p>
      <h1>Copy-paste detector</h1>
      <p style={{ opacity: 0.8 }}>
        Behavioral demo only: it tracks <em>how</em> text entered the box (keystrokes vs paste/drop), not{" "}
        <em>what</em> it says. It can’t tell AI-written from human-written — only typed from pasted, and
        metronome typing from human rhythm.
      </p>

      <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "1fr", marginTop: "1rem" }}>
        <textarea
          ref={boxRef}
          value={value}
          onChange={handleChange}
          onPaste={handlePaste}
          onDrop={handleDrop}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          rows={8}
          placeholder="Type here… or paste something in (Ctrl+V) and watch the score change."
          style={{
            width: "100%",
            padding: "0.75rem",
            fontSize: "1rem",
            fontFamily: "inherit",
            borderRadius: "0.5rem",
          }}
        />

        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          <button onClick={simulateNaive} disabled={simulating !== null}>
            {simulating === "naive" ? "Typing…" : "Simulate naive bot"}
          </button>
          <button onClick={simulateHumanized} disabled={simulating !== null}>
            {simulating === "humanized" ? "Typing…" : "Simulate sneaky bot"}
          </button>
          {simulating !== null && <button onClick={() => stopSim(simulating)}>Stop</button>}
          <button onClick={insertPastedSample}>Insert pasted sample</button>
          <button onClick={clear}>Clear</button>
        </div>

        <div className="card" style={{ textAlign: "left" }}>
          <div style={{ fontSize: "2rem", fontWeight: 700 }}>{total === 0 ? "—" : `${humanPct}% human-typed`}</div>
          <div
            style={{
              height: "0.6rem",
              borderRadius: "999px",
              background: "#8884",
              overflow: "hidden",
              margin: "0.5rem 0",
            }}
          >
            <div style={{ width: `${humanPct}%`, height: "100%", background: "currentColor" }} />
          </div>
          <p style={{ margin: 0 }}>{provenanceVerdict}</p>
          <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem" }}>
            <li>Typed chars: {typed}</li>
            <li>Pasted/dropped chars: {pasted}</li>
            <li>Keystrokes: {keystrokes}</li>
            <li>Paste events: {pasteCount}</li>
            <li>Drop events: {dropCount}</li>
            <li>Typing speed: {wpm} wpm</li>
          </ul>
        </div>

        <div className="card" style={{ textAlign: "left" }}>
          <h2 style={{ marginTop: 0 }}>Typing rhythm — human or script?</h2>
          <p style={{ margin: "0 0 0.5rem", opacity: 0.8 }}>
            Each bar is the gap before one typed character. Humans burst and pause; naive bots tick evenly.
          </p>
          {gapsView.length === 0 ? (
            <p style={{ opacity: 0.7 }}>No typed rhythm yet — type a sentence.</p>
          ) : (
            <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 48 }}>
              {gapsView.map((g, i) => (
                <div
                  key={i}
                  title={`${Math.round(g)} ms`}
                  style={{
                    flex: 1,
                    height: `${Math.max(6, Math.min(100, (g / maxGap) * 100))}%`,
                    background: "currentColor",
                    opacity: 0.7,
                  }}
                />
              ))}
            </div>
          )}
          <p style={{ fontWeight: 600 }}>{rhythmVerdict}</p>
          <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem" }}>
            <li>
              Gaps measured: {rhythm.events} · mean {Math.round(rhythm.mean)} ms · min{" "}
              {Math.round(rhythm.min)} ms
            </li>
            <li>
              Variation (CV): {rhythm.events === 0 ? "—" : rhythm.cv.toFixed(2)} (humans ≈ 0.4+, metronome ≈
              0.0)
            </li>
            <li>
              Key hold (dwell): {rhythm.dwellAvg === null ? "—" : `${Math.round(rhythm.dwellAvg)} ms avg`}
            </li>
            <li>
              Trusted key events:{" "}
              {rhythm.trustedPct === null ? "—" : `${Math.round(rhythm.trustedPct)}%`} (
              {rhythm.untrusted} untrusted)
            </li>
            <li>Corrections (backspace/delete): {rhythm.corrections}</li>
          </ul>
        </div>

        <div>
          <h2>How the detection works — and its limits</h2>
          <ul>
            <li>
              <strong>Even rhythm (CV near 0):</strong> a dead giveaway for naive scripts typing on a fixed
              timer. Try “Simulate naive bot”.
            </li>
            <li>
              <strong>isTrusted=false:</strong> key events injected by page JavaScript carry this flag. Try
              “Simulate sneaky bot” — its rhythm looks human, but the events are still injected, so it gets
              caught anyway.
            </li>
            <li>
              <strong>Hard limit:</strong> automation that drives the real input pipeline (Playwright/CDP
              keyboard, a hardware USB bot) produces trusted events with human-like timing. That is
              indistinguishable client-side — catching it needs server-side analysis or challenges.
            </li>
          </ul>
        </div>

        <div>
          <h2>Event log</h2>
          {log.length === 0 ? (
            <p style={{ opacity: 0.7 }}>No events yet.</p>
          ) : (
            <ol style={{ paddingLeft: "1.2rem" }}>
              {log.map((entry, i) => (
                <li key={`${entry.time}-${i}`}>
                  <code>{entry.time}</code> <strong>{entry.kind}</strong> — {entry.detail}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </main>
  );
}
