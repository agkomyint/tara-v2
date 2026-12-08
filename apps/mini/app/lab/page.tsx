'use client';

import Link from "next/link";
import { useRef, useState } from "react";
import {
  SessionRecorder,
  diffText,
  extractFeatures,
  type LabeledSession,
} from "@/lib/keystroke/features";
import {
  contributions,
  evaluate,
  fitModel,
  predictProba,
  stratifiedSplit,
  type EvalResult,
  type LogisticModel,
} from "@/lib/keystroke/model";
import { seedDataset } from "@/lib/keystroke/synth";

const LS_SESSIONS = "mini-klab-sessions";
const LS_MODEL = "mini-klab-model";

function loadSessions(): LabeledSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LS_SESSIONS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { sessions?: LabeledSession[] };
    return Array.isArray(parsed.sessions) ? parsed.sessions : [];
  } catch {
    return [];
  }
}

function loadModel(): LogisticModel | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(LS_MODEL);
    return raw ? (JSON.parse(raw) as LogisticModel) : null;
  } catch {
    return null;
  }
}

export default function LabPage() {
  const [value, setValue] = useState("");
  const [sessions, setSessions] = useState<LabeledSession[]>(loadSessions);
  const [model, setModel] = useState<LogisticModel | null>(loadModel);
  const [evalResult, setEvalResult] = useState<EvalResult | null>(null);
  const [evalSize, setEvalSize] = useState(0);
  const [pHuman, setPHuman] = useState<number | null>(null);
  const [why, setWhy] = useState<{ name: string; value: number }[]>([]);
  const [sawMouse, setSawMouse] = useState(false);
  const [sawTouch, setSawTouch] = useState(false);

  const recorder = useRef<SessionRecorder | null>(null);
  const armed = useRef<null | "paste" | "drop">(null);

  function rec(): SessionRecorder {
    if (!recorder.current) recorder.current = new SessionRecorder();
    return recorder.current;
  }

  function persist(next: LabeledSession[]) {
    setSessions(next);
    try {
      localStorage.setItem(LS_SESSIONS, JSON.stringify({ sessions: next }));
    } catch {
      // storage full or unavailable — sessions still live in memory
    }
  }

  function refreshLive() {
    const snap = rec().snapshot();
    setSawMouse(snap.sawMouse);
    setSawTouch(snap.sawTouch);
    const total = snap.typedChars + snap.pastedChars;
    const m = model;
    if (m && total >= 5) {
      const x = extractFeatures(snap);
      setPHuman(predictProba(m, x));
      setWhy(contributions(m, x).slice(0, 3));
    } else {
      setPHuman(null);
      setWhy([]);
    }
  }

  function save(label: LabeledSession["label"]) {
    const snap = rec().snapshot();
    if (snap.typedChars + snap.pastedChars === 0) return;
    const modality = snap.sawTouch && !snap.sawMouse ? "mobile" : "desktop";
    const entry: LabeledSession = {
      id: `r-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      label,
      source: `recorded-${modality}`,
      data: snap,
    };
    persist([...sessions, entry]);
    rec().reset();
    setValue("");
    setPHuman(null);
    setWhy([]);
    setSawMouse(false);
    setSawTouch(false);
  }

  function train() {
    if (sessions.length < 8) return;
    const labels = sessions.map((s) => (s.label === "human" ? 1 : 0));
    const { train, test } = stratifiedSplit(sessions, labels, 0.25, 11);
    const trainX = train.map((s) => extractFeatures(s.data));
    const trainY = train.map((s) => (s.label === "human" ? 1 : 0));
    const m = fitModel(trainX, trainY, 11);
    const testX = test.map((s) => extractFeatures(s.data));
    const testY = test.map((s) => (s.label === "human" ? 1 : 0));
    const ev = evaluate(m, testX, testY);
    setModel(m);
    setEvalResult(ev);
    setEvalSize(test.length);
    try {
      localStorage.setItem(LS_MODEL, JSON.stringify(m));
    } catch {
      // ignore
    }
    refreshLive();
  }

  function seed() {
    const fresh = seedDataset(7);
    const ids = new Set(sessions.map((s) => s.id));
    persist([...sessions, ...fresh.filter((s) => !ids.has(s.id))]);
  }

  function clearAll() {
    persist([]);
    setModel(null);
    setEvalResult(null);
    setEvalSize(0);
    try {
      localStorage.removeItem(LS_MODEL);
    } catch {
      // ignore
    }
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify({ version: 1, sessions }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "keystroke-sessions.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { sessions?: LabeledSession[] };
      if (!Array.isArray(parsed.sessions)) return;
      const valid = parsed.sessions.filter(
        (s) => (s.label === "human" || s.label === "bot") && s.data && typeof s.id === "string",
      );
      const ids = new Set(sessions.map((s) => s.id));
      persist([...sessions, ...valid.filter((s) => !ids.has(s.id))]);
    } catch {
      // bad file — ignore
    }
    e.target.value = "";
  }

  const humans = sessions.filter((s) => s.label === "human").length;
  const bots = sessions.length - humans;
  const weights = model
    ? model.features
        .map((name, j) => ({ name, value: model.weights[j] }))
        .sort((a, b) => b.value - a.value)
    : [];

  return (
    <main style={{ maxWidth: "60rem", textAlign: "left" }}>
      <p>
        <Link href="/">← mini</Link> · <Link href="/detect">detector demo</Link>
      </p>
      <h1>Behavior lab — train a tiny human-vs-bot model</h1>
      <p style={{ opacity: 0.8 }}>
        Passive classification, no CAPTCHA: record typing + mouse + touch behavior, label sessions, train a
        logistic regression (~32 weights, runs in the browser), and watch it score new input live. Everything
        stays in this browser’s localStorage.
      </p>

      {/* 1. collect */}
      <h2>1. Record a session</h2>
      <p style={{ opacity: 0.8 }}>
        Type naturally for a <strong>human</strong> sample. For a <strong>bot</strong> sample, paste AI-written
        text — that’s exactly the “AI-filled form” we want to catch. Works with mouse on desktop and touch on
        mobile.
      </p>
      <textarea
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          const { inserted } = diffText(value, next);
          const inputType = (e.nativeEvent as InputEvent).inputType ?? "";
          const viaPaste =
            armed.current !== null || inputType === "insertFromPaste" || inputType === "insertFromDrop";
          armed.current = null;
          const hidden = typeof document !== "undefined" && document.hidden;
          if (viaPaste) rec().pastedInsert(inserted.length, Date.now(), hidden);
          else rec().typedInsert(inserted.length, Date.now(), hidden);
          setValue(next);
          refreshLive();
        }}
        onPaste={() => {
          armed.current = "paste";
        }}
        onDrop={(e) => {
          e.preventDefault();
          const text = e.dataTransfer?.getData("text") ?? "";
          const hidden = typeof document !== "undefined" && document.hidden;
          rec().pastedInsert(text.length, Date.now(), hidden);
          setValue((prev) => prev + text);
          refreshLive();
        }}
        onKeyDown={(e) => {
          if (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter") {
            rec().keydown(e.key, e.code, e.isTrusted);
            refreshLive();
          }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") rec().copy();
        }}
        onKeyUp={(e) => rec().keyup(e.code)}
        onCopy={() => rec().copy()}
        onMouseMove={(e) => rec().mouseMove(e.clientX, e.clientY)}
        onMouseDown={() => rec().mouseDown()}
        onMouseUp={() => rec().mouseUp()}
        onTouchStart={(e) => {
          for (const t of Array.from(e.changedTouches)) rec().touchStartTap(t.identifier);
        }}
        onTouchMove={(e) => {
          for (const t of Array.from(e.changedTouches)) rec().touchMove(t.clientX, t.clientY);
        }}
        onTouchEnd={(e) => {
          for (const t of Array.from(e.changedTouches)) rec().touchEndTap(t.identifier);
        }}
        onWheel={() => rec().scroll()}
        onBlur={() => rec().blur()}
        rows={6}
        placeholder="Type or paste here… then save it with a label."
        style={{ width: "100%", padding: "0.75rem", fontSize: "1rem", fontFamily: "inherit", borderRadius: "0.5rem" }}
      />
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.5rem" }}>
        <button onClick={() => save("human")}>Save as HUMAN</button>
        <button onClick={() => save("bot")}>Save as BOT / AI-filled</button>
        <span style={{ opacity: 0.7, alignSelf: "center" }}>
          modality: {sawMouse ? "🖱 mouse" : ""} {sawTouch ? "👆 touch" : ""}{" "}
          {!sawMouse && !sawTouch ? "(no pointer yet)" : ""}
        </span>
      </div>

      {model && (
        <div className="card" style={{ textAlign: "left", marginTop: "1rem" }}>
          <strong>Live: {pHuman === null ? "need 5+ chars…" : `${Math.round(pHuman * 100)}% human`}</strong>
          <div style={{ height: "0.6rem", borderRadius: "999px", background: "#8884", overflow: "hidden", margin: "0.5rem 0" }}>
            <div style={{ width: `${Math.round((pHuman ?? 0) * 100)}%`, height: "100%", background: "currentColor" }} />
          </div>
          {why.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
              {why.map((c) => (
                <li key={c.name}>
                  <code>{c.name}</code> {c.value >= 0 ? "→ human" : "→ bot"} ({c.value >= 0 ? "+" : ""}
                  {c.value.toFixed(2)})
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 2. dataset */}
      <h2>2. Dataset ({sessions.length} sessions: {humans} human, {bots} bot)</h2>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button onClick={seed}>Seed synthetic data</button>
        <button onClick={exportJson}>Export JSON</button>
        <label style={{ border: "1px solid currentColor", borderRadius: "0.5rem", padding: "0.4rem 0.8rem", cursor: "pointer" }}>
          Import JSON
          <input type="file" accept="application/json" onChange={importJson} style={{ display: "none" }} />
        </label>
        <button onClick={clearAll}>Clear all</button>
      </div>
      {sessions.length > 0 && (
        <ol style={{ paddingLeft: "1.2rem" }}>
          {sessions.slice(-12).map((s) => {
            const total = s.data.typedChars + s.data.pastedChars;
            const pastePct = total === 0 ? 0 : Math.round((s.data.pastedChars / total) * 100);
            return (
              <li key={s.id}>
                <strong>{s.label}</strong> <code>{s.source}</code> — {total} chars, {pastePct}% pasted,{" "}
                {s.data.mouseTrail.length} mouse pts, {s.data.tapDwellsMs.length} taps,{" "}
                {s.data.totalKeys === 0
                  ? "no keys"
                  : `${Math.round((s.data.untrustedKeys / s.data.totalKeys) * 100)}% untrusted`}
              </li>
            );
          })}
        </ol>
      )}
      {sessions.length > 12 && <p style={{ opacity: 0.7 }}>…showing latest 12 of {sessions.length}</p>}

      {/* 3. train */}
      <h2>3. Train &amp; evaluate</h2>
      <button onClick={train} disabled={sessions.length < 8}>
        Train logistic regression
      </button>
      {sessions.length < 8 && <p style={{ opacity: 0.7 }}>Need at least 8 sessions (seed synthetic data to start).</p>}
      {evalResult && (
        <div className="card" style={{ textAlign: "left", marginTop: "0.5rem" }}>
          <p>
            Held-out accuracy: <strong>{(evalResult.accuracy * 100).toFixed(1)}%</strong> on {evalSize}{" "}
            sessions (TP {evalResult.tp} · TN {evalResult.tn} · FP {evalResult.fp} · FN {evalResult.fn})
          </p>
          <p>Train accuracy: {(model!.trainAccuracy * 100).toFixed(1)}% · trained {model!.trainedAt}</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
            <div>
              <h3>Pushes toward HUMAN</h3>
              <ul style={{ paddingLeft: "1.2rem" }}>
                {weights.slice(0, 5).map((w) => (
                  <li key={w.name}>
                    <code>{w.name}</code> (+{w.value.toFixed(2)})
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3>Pushes toward BOT</h3>
              <ul style={{ paddingLeft: "1.2rem" }}>
                {weights.slice(-5).reverse().map((w) => (
                  <li key={w.name}>
                    <code>{w.name}</code> ({w.value.toFixed(2)})
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
