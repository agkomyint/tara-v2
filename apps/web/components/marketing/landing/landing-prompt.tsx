"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, FileText, LoaderCircle, Search } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";

const question = "Help me plan research on air quality in my city.";

const parts: { title?: string; text: string }[] = [
  { text: "Start with one question: how does air quality vary across your city?" },
  { title: "1. Find a baseline", text: "Get hourly PM2.5 readings from nearby monitoring stations, with where and when each was taken." },
  { title: "2. Compare locations", text: "Pick areas near traffic, homes and green space. Compare the same hours and days." },
  { title: "3. Check the evidence", text: "Read recent studies on local pollution sources and keep their limits beside your notes." },
  { text: "Next: choose a time period and map the stations you can use." },
];

/** Each part knows the word count at which it begins, so rendering needs no running total. A title costs one beat. */
const answer = parts.reduce<{ title?: string; words: string[]; start: number }[]>((list, part) => {
  const previous = list.at(-1);
  const start = previous ? previous.start + previous.words.length + (previous.title ? 1 : 0) : 0;
  return [...list, { title: part.title, words: part.text.split(" "), start }];
}, []);
const last = answer[answer.length - 1];
const totalBeats = last.start + last.words.length + (last.title ? 1 : 0);

const CHAR_MS = 30;
const WORD_MS = 55;
const T = { type: 300, sent: 2000, search: 2700, read: 4100, answer: 5500 } as const;
const END = T.answer + totalBeats * WORD_MS + 200;
const appear = "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300";

export function LandingPrompt() {
  const scroll = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [elapsed, setElapsed] = useState(0);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (!run) return;
    let frame = 0;
    let startedAt: number | null = null;
    const tick = (now: number) => {
      startedAt ??= now;
      const value = Math.min(now - startedAt, END);
      setElapsed(value);
      if (value < END) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [run]);

  const typedChars = elapsed > T.type ? Math.floor((elapsed - T.type) / CHAR_MS) : 0;
  const typed = typedChars >= question.length;
  const sent = elapsed >= T.sent;
  const researching = elapsed >= T.search;
  const reading = elapsed >= T.read;
  const answering = elapsed >= T.answer;
  const beats = answering ? Math.floor((elapsed - T.answer) / WORD_MS) : 0;
  const complete = elapsed >= END;

  useEffect(() => {
    const panel = scroll.current;
    if (panel && following.current) panel.scrollTop = panel.scrollHeight;
  }, [beats, researching, reading]);

  function startDemo() {
    following.current = true;
    setElapsed(0);
    setRun((value) => value + 1);
  }

  function reset() {
    following.current = true;
    setRun(0);
    setElapsed(0);
    if (scroll.current) scroll.current.scrollTop = 0;
  }

  return (
    <div onDoubleClick={reset} onPointerEnter={(event) => { if (event.pointerType === "mouse" && (!run || complete)) startDemo(); }} onPointerDown={(event) => { if (event.pointerType !== "mouse" && (!run || complete)) startDemo(); }} onFocus={() => { if (!run) startDemo(); }} className="relative mx-auto h-[320px] w-full max-w-md text-sm sm:h-[360px]" aria-label="Simulated Tara research conversation">
      <div className={`absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${sent ? "translate-y-0" : "translate-y-[80px] sm:translate-y-[100px]"}`}>
        <div>
          <h2 className="font-[family-name:var(--font-landing-serif)] text-2xl leading-tight tracking-[-0.025em] sm:text-3xl">Start with a question</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Hover or tap to see Tara in action.</p>
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-0 top-20 flex min-h-0 flex-col overflow-hidden bg-background">
        <ScrollArea className={`${sent ? "opacity-100" : "pointer-events-none opacity-0"} flex-1 transition-opacity duration-500 motion-reduce:transition-none`} viewportRef={scroll} viewportProps={{ tabIndex: 0, "aria-label": "Demo conversation, scroll to read", className: "overscroll-contain", onScroll: () => { const panel = scroll.current; if (panel) following.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 36; } }}>
          <div className="space-y-4 p-4 pb-20">
          {sent && <div className={`ml-auto w-fit max-w-[90%] rounded-2xl bg-muted px-4 py-2.5 leading-6 ${appear}`}>{question}</div>}
          {sent && !researching && <p className={`flex items-center gap-2 text-xs text-muted-foreground ${appear}`}><LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />Thinking…</p>}
          {researching && <div className="space-y-2 text-xs text-muted-foreground">
            <div className={`flex items-center gap-2 ${appear}`}>{reading ? <Check aria-hidden="true" className="size-3.5 text-accent" /> : <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />}<Search aria-hidden="true" className="size-3.5" /><span>{reading ? "Found monitoring data" : "Searching for monitoring data…"}</span></div>
            {reading && <div className={`flex items-center gap-2 ${appear}`}>{answering ? <Check aria-hidden="true" className="size-3.5 text-accent" /> : <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />}<FileText aria-hidden="true" className="size-3.5" /><span>{answering ? "Reviewed research methods" : "Reviewing research methods…"}</span></div>}
          </div>}
          {answering && <div className="space-y-3 leading-6 text-foreground">
            {answer.map((part) => {
              if (beats <= part.start) return null;
              const visible = part.words.slice(0, Math.max(0, beats - part.start - (part.title ? 1 : 0)));
              return (
                <div key={part.start}>
                  {part.title && <p className={`font-medium ${appear}`}>{part.title}</p>}
                  <p>{visible.map((word, index) => <span key={index} className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">{word} </span>)}</p>
                </div>
              );
            })}
          </div>}
          </div>
        </ScrollArea>
        <div className={`absolute inset-x-0 bottom-0 m-2 flex items-center gap-3 rounded-xl border border-border bg-card/85 px-3 py-2 backdrop-blur transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${sent ? "translate-y-0" : "-translate-y-[110px] sm:-translate-y-[130px]"}`}>
          <p className={`min-w-0 flex-1 leading-6 ${typedChars > 0 && !sent ? "text-foreground" : "text-muted-foreground"}`}>{sent ? "Ask a follow-up" : typedChars > 0 ? question.slice(0, typedChars) : "Ask Tara a research question"}{!sent && typedChars > 0 && <span aria-hidden="true" className="text-accent motion-safe:animate-pulse">▍</span>}</p>
          <span aria-hidden="true" className={`flex size-7 shrink-0 items-center justify-center rounded-full transition-colors duration-300 motion-reduce:transition-none ${typed && !sent ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}><ArrowUp className="size-3.5" /></span>
        </div>
      </div>
    </div>
  );
}
