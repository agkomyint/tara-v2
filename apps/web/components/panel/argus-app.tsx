"use client";

import { ExternalLink, House, RotateCw } from "lucide-react";
import { useRef } from "react";
import { AppBar } from "@/components/panel/app-bar";

/**
 * ARGUS: turn the videos, pictures and recordings a member uploads into data products. It is its own Next.js app
 * (`apps/argus`), served on Taraspace's own address at `/argus`, so it runs on the member's Tara sign-in and credit;
 * Orbit shows it in a frame. It is first-party code, not a member's artifact, so the artifact frame rules do not apply.
 */
export function ArgusApp({ bar }: { bar: HTMLElement | null }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const go = (path: string) => { if (frame.current) frame.current.src = path; };
  const here = () => frame.current?.contentWindow?.location.href ?? "/argus/projects";

  return <section aria-label="ARGUS" className="flex min-h-0 flex-1 flex-col">
    <AppBar
      slot={bar}
      crumbs={[{ label: "ARGUS" }]}
      menu={[
        { label: "Your projects", icon: House, onSelect: () => go("/argus/projects") },
        { label: "Reload", icon: RotateCw, onSelect: () => frame.current?.contentWindow?.location.reload() },
        { label: "Open in a new tab", icon: ExternalLink, onSelect: () => window.open(here(), "_blank", "noopener"), separated: true },
      ]}
    />
    <iframe ref={frame} src="/argus/projects" title="ARGUS" className="min-h-0 w-full flex-1 border-0 bg-background" allow="camera; microphone; clipboard-write; fullscreen" />
  </section>;
}
