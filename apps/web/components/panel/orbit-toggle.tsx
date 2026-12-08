"use client";

import { Orbit } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ORBIT_APPS, type AppId } from "@/lib/orbit/apps";

/**
 * The one Orbit button, used in both places so opening and closing feel like the same control:
 * in the chat header while Orbit is closed, and at the head of Orbit's own header while it is open.
 * Same planet, same box (32px, 14px glyph on one 20px line), same label; `expanded` says which way it acts.
 * While an app is open, that app's icon sits beside the planet, so the open app is named by its own mark.
 */
export function OrbitToggle({ expanded, active, onToggle, compact = false }: { expanded: boolean; active: AppId | null; onToggle: () => void; compact?: boolean }) {
  const AppIcon = active ? ORBIT_APPS[active].icon : null;
  if (compact) {
    return <button
      type="button"
      className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition-transform motion-safe:active:scale-95"
      aria-label={expanded ? "Hide Orbit" : "Orbit"}
      aria-expanded={expanded}
      title={expanded ? "Hide Orbit" : "Orbit: your apps"}
      onClick={onToggle}
    >
      <Orbit className="block size-4" strokeWidth={2} aria-hidden="true" />
    </button>;
  }
  return <Button
    type="button"
    variant="ghost"
    size="sm"
    className="relative h-8 shrink-0 gap-2 rounded-lg px-1.5 text-sm font-medium text-muted-foreground hover:text-foreground motion-safe:transition-transform motion-safe:active:scale-95 [&_svg]:size-3.5"
    aria-label={expanded ? "Hide Orbit" : "Orbit"}
    aria-expanded={expanded}
    title={expanded ? "Hide Orbit" : "Orbit: your apps"}
    onClick={onToggle}
  >
    <span className="flex h-5 w-5 shrink-0 items-center justify-center leading-none">
      <Orbit className="block size-4" strokeWidth={2} aria-hidden="true" />
    </span>
    {AppIcon && active ? (
      <span className="orbit-current flex h-5 min-w-0 items-center leading-none">
        <span className="flex h-5 items-center truncate text-sm leading-5 font-medium text-foreground">{ORBIT_APPS[active].name}</span>
      </span>
    ) : (
      <span className="hidden h-5 items-center text-sm leading-5 font-medium @md:flex">Orbit</span>

    )}
  </Button>;
}
