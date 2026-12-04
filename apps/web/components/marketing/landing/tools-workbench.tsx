"use client";

import Image from "next/image";
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";

import { ledger, statusLabels } from "@/components/marketing/landing/platform-data";

function ToolScene({ tool }: { tool: string }) {
  return (
    <svg viewBox="25 0 310 130" className="h-44 w-full text-accent lg:h-48" fill="none" aria-hidden="true">
      {tool === "pentool" ? <>
        <path d="M55 95 115 20M245 110 305 35" className="stroke-muted-foreground" strokeWidth="1" />
        <path d="M55 95C115 20 245 110 305 35" stroke="currentColor" strokeWidth="3" />
        {[ [55,95], [305,35] ].map(([x,y]) => <rect key={x} x={x-4} y={y-4} width="8" height="8" className="fill-foreground" />)}
        <circle cx="115" cy="20" r="4" stroke="currentColor" /><circle cx="245" cy="110" r="4" stroke="currentColor" />
      </> : tool === "taraference" || tool === "platform" ? <>
        <rect x="135" y="30" width="70" height="70" rx="12" className="fill-background stroke-border" />
        {[40,55,70,85].map(y => <path key={y} d={`M120 ${y}h15m70 0h15`} stroke="currentColor" />)}
        <path d="M155 53h30v25h-30z" stroke="currentColor" />
        <path d="M35 65h80m110 0h100" className="stroke-border" />
        {[245,270,295].map((x,i) => <rect key={x} x={x} y="59" width="12" height="12" rx="3" fill="currentColor" className="motion-safe:animate-pulse" style={{ animationDelay: `${i * 250}ms` }} />)}
      </> : tool === "argus" ? <>
        {[30,50,70].map((y,i) => <g key={y}><circle cx="50" cy={y+10} r="4" stroke="currentColor" /><path d={`M65 ${y+10}h${30+i*10}`} className="stroke-muted-foreground" /></g>)}
        <path d="M125 65h30m-5-5 5 5-5 5" className="stroke-muted-foreground" />
        <path d="M180 25v80h145" className="stroke-border" /><path d="m190 88 22-20 22 9 22-32 22 10 29-29" stroke="currentColor" strokeWidth="2" />
      </> : tool === "lsi" ? <>
        <path d="m180 65-85-35m85 35 85-35m-85 35-75 40m75-40 85 40" className="stroke-border" />
        {[[180,65],[95,30],[265,30],[105,105],[265,105]].map(([x,y],i) => <g key={x+y}><rect x={x-22} y={y-14} width="44" height="28" rx="5" className="fill-background stroke-border" /><path d={`M${x-12} ${y-3}h24m-24 7h16`} stroke={i === 0 ? "currentColor" : "var(--muted-foreground)"} /></g>)}
      </> : tool === "taraspace" ? <>
        <rect x="160" y="15" width="145" height="30" rx="12" className="fill-muted" />
        <path d="M55 70h200m-200 13h240m-240 13h170" className="stroke-muted-foreground" strokeLinecap="round" strokeWidth="3" />
        <circle cx="40" cy="70" r="3" fill="currentColor" />
      </> : <>
        <rect x="40" y="10" width="280" height="112" rx="8" className="fill-background stroke-border" />
        <path d="M40 33h280" className="stroke-border" /><circle cx="54" cy="22" r="2" fill="currentColor" />
        <text x="57" y="57" fill="currentColor" fontSize="11" fontFamily="monospace">$ kest research</text>
        {["Plan the study", "Research & review", "Write the report"].map((label,i) => <g key={label}><path d={`m58 ${72+i*16} 3 3 5-6`} stroke="currentColor" /><text x="78" y={76+i*16} className="fill-muted-foreground" fontSize="10" fontFamily="monospace">{label}</text></g>)}
      </>}
    </svg>
  );
}

export function ToolsWorkbench() {
  const [active, setActive] = useState("kest");
  const entry = ledger.find((item) => item.key === active) ?? ledger[0];

  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="grid items-center gap-6 lg:grid-cols-2 lg:gap-10">
        {/* min-h fits the longest entry (name + 4 summary lines + link below sm, 3 lines from sm up) so switching tools never moves the layout. */}
        <div className="order-2 min-h-40 text-left sm:min-h-36">
          <div aria-live="polite" aria-atomic="true">
            <p className="font-medium">{entry.name} <span className="ml-2 text-xs font-normal text-muted-foreground">{entry.status === "private" ? "In development" : statusLabels[entry.status]}</span></p>
            <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">{entry.summary}</p>
          </div>
          {entry.href && <a href={entry.href} {...(entry.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})} className="mt-2 inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">{entry.hrefLabel}<ArrowUpRight className="size-3" /></a>}
        </div>
        <div key={active} className="order-1 rounded-2xl bg-background/60 p-3 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
          <ToolScene tool={active} />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-4 sm:gap-6" aria-label="Choose a tool to preview">
        {ledger.map((item) => <button key={item.key} type="button" onPointerEnter={() => setActive(item.key)} onFocus={() => setActive(item.key)} onClick={() => setActive(item.key)} aria-label={`Preview ${item.name}`} aria-pressed={active === item.key} className={`w-14 rounded-2xl p-1 transition-[transform,opacity] duration-200 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring motion-reduce:transition-none sm:w-16 ${active === item.key ? "-translate-y-1 opacity-100" : "opacity-50 hover:opacity-100"}`}>
          <Image src={item.mark} alt="" width={64} height={64} unoptimized className="h-auto w-full rounded-2xl" />
        </button>)}
      </div>
    </div>
  );
}
