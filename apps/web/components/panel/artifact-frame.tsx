"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";

import { buildRunnerHtml, RUNNER_ERROR, RUNNER_READY, warmRunnerScripts, type ArtifactFiles } from "@/lib/artifacts/runner";

const MIC_REQUEST = "tara-artifact-mic";
const MIC_DATA = "tara-mic-data";
const MIC_ERROR = "tara-mic-error";

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) {
      this.b.set(ch, this.n); this.n += ch.length;
      if (this.n >= 1024) { this.port.postMessage(this.b.slice(0)); this.n = 0; }
    }
    return true;
  }
}
registerProcessor("tap", Tap);`;

type MicSession = { ctx: AudioContext; stream: MediaStream };

/**
 * Runs artifact code in a sandboxed frame. `allow-scripts` without `allow-same-origin` gives the code an
 * opaque origin, so it cannot read our cookies or call our API — and it cannot ask for devices either:
 * an opaque origin gets no microphone prompt at all. So the parent page (a real origin) captures the mic
 * after the person's grant and streams 16 kHz mono chunks in; artifacts use `tara/mic`, never getUserMedia.
 * Capture stops when the artifact asks, the frame goes away, or the preview changes.
 */
export function ArtifactFrame({ files, onError }: { files: ArtifactFiles; onError: (message: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => buildRunnerHtml(files, typeof window === "undefined" ? "" : window.location.origin), [files]);
  const mic = useRef<MicSession | null>(null);
  // The frame fetches React and Babel and compiles the files before anything shows: until it says it is up
  // (or broke), a spinner covers the blank page.
  const [up, setUp] = useState<string | null>(null);
  const starting = up !== html;

  useEffect(() => { warmRunnerScripts(); }, []);

  useEffect(() => {
    const stopMic = () => {
      const session = mic.current;
      mic.current = null;
      if (!session) return;
      session.stream.getTracks().forEach((track) => track.stop());
      void session.ctx.close().catch(() => {});
    };

    const startMic = async () => {
      if (mic.current) return;
      const target = frame.current?.contentWindow;
      if (!target) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
        });
        const ctx = new AudioContext({ sampleRate: 16000 });
        const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
        try {
          await ctx.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }
        const src = ctx.createMediaStreamSource(stream);
        const node = new AudioWorkletNode(ctx, "tap");
        const mute = ctx.createGain();
        mute.gain.value = 0;
        src.connect(node).connect(mute).connect(ctx.destination);
        node.port.onmessage = (event: MessageEvent<Float32Array>) => {
          target.postMessage({ type: MIC_DATA, samples: event.data }, "*");
        };
        if (ctx.state !== "running") await ctx.resume();
        mic.current = { ctx, stream };
      } catch (error) {
        const message = error instanceof DOMException && error.name === "NotAllowedError"
          ? "Microphone blocked — allow it for this site, then try again."
          : "The microphone could not be started here.";
        target.postMessage({ type: MIC_ERROR, message }, "*");
      }
    };

    const listen = (event: MessageEvent) => {
      // Only trust messages from our own frame.
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: string; message?: unknown; action?: unknown } | null;
      if (data?.type === RUNNER_READY) setUp(html);
      else if (data?.type === RUNNER_ERROR && typeof data.message === "string") { setUp(html); onError(data.message); }
      else if (data?.type === MIC_REQUEST && data.action === "start") void startMic();
      else if (data?.type === MIC_REQUEST && data.action === "stop") stopMic();
    };
    window.addEventListener("message", listen);
    return () => {
      window.removeEventListener("message", listen);
      stopMic();
    };
  }, [onError, html]);

  return <div className="relative flex min-h-0 flex-1 flex-col">
    <iframe ref={frame} key={html} title="Artifact preview" sandbox="allow-scripts allow-pointer-lock" allow="autoplay" referrerPolicy="no-referrer" srcDoc={html} className={`min-h-0 w-full flex-1 border-0 bg-white transition-opacity duration-200 motion-reduce:transition-none ${starting ? "opacity-0" : "opacity-100"}`} />
    {starting ? <div role="status" className="absolute inset-0 grid place-items-center bg-background">
      <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground">
        <LoaderCircle className="size-6 animate-spin text-accent motion-reduce:animate-none" aria-hidden="true" />
        <span>Starting…</span>
      </div>
    </div> : null}
  </div>;
}
