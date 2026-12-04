"use client";

import { useEffect, useMemo, useRef } from "react";

import { buildRunnerHtml, RUNNER_ERROR, type ArtifactFiles } from "@/lib/artifacts/runner";

/**
 * Runs artifact code in a sandboxed frame. `allow-scripts` without `allow-same-origin` gives the code an
 * opaque origin, so it cannot read our cookies or call our API. Its errors come back through postMessage.
 */
export function ArtifactFrame({ files, onError }: { files: ArtifactFiles; onError: (message: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => buildRunnerHtml(files), [files]);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      // Only trust messages from our own frame.
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: string; message?: unknown } | null;
      if (data?.type === RUNNER_ERROR && typeof data.message === "string") onError(data.message);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [onError]);

  return <iframe ref={frame} key={html} title="Artifact preview" sandbox="allow-scripts allow-pointer-lock" allow="autoplay" srcDoc={html} className="min-h-0 w-full flex-1 border-0 bg-white" />;
}
