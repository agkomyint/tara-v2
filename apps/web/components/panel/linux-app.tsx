"use client";

import { useEffect, useRef } from "react";
import "@xterm/xterm/css/xterm.css";

import { showLinux } from "@/lib/orbit/linux";

/** Only the shell. Everything it has to say, it says in the terminal. */
export function LinuxApp() {
  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => (screen.current ? showLinux(screen.current) : undefined), []);
  return <section aria-label="Linux shell" className="min-h-0 flex-1 overflow-hidden p-2">
    <div ref={screen} className="h-full w-full" />
  </section>;
}
