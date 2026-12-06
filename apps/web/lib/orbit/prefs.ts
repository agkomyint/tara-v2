/** How this browser likes Orbit to look. Not part of a session and not sent anywhere. */
import { useSyncExternalStore } from "react";

import { DEFAULT_DOCK, DOCK_MAX, isApp, type AppId } from "@/lib/orbit/apps";
import { parseCredit, type PhotoCredit } from "@/lib/orbit/openverse";

export const WALLPAPERS = [["none", "None"], ["dawn", "Dawn"], ["ocean", "Ocean"], ["forest", "Forest"], ["dusk", "Dusk"]] as const;
export const ICON_STYLES = [["colour", "Colour"], ["accent", "Accent"], ["plain", "Plain"], ["glass", "Glass"]] as const;
export const ICON_SHAPES = [["squircle", "Rounded"], ["circle", "Circle"], ["square", "Square"]] as const;
export const SIZES = [["small", "Small"], ["medium", "Medium"], ["large", "Large"]] as const;
type Size = (typeof SIZES)[number][0];
export const ACCENTS = [["tara", "Tara"], ["violet", "Violet"], ["blue", "Blue"], ["green", "Green"], ["pink", "Pink"], ["orange", "Orange"], ["red", "Red"]] as const;
export const APP_NAMES = [["shown", "Show"], ["hidden", "Hide"]] as const;
export const SPACINGS = [["tight", "Tight"], ["normal", "Normal"], ["roomy", "Roomy"]] as const;
export const RAIL_SIZES = [["slim", "Slim"], ["normal", "Normal"]] as const;
export const DIMS = [["light", "Light"], ["medium", "Medium"], ["strong", "Strong"]] as const;
/** The veil over a photo wallpaper. */
export const VEILS = { light: "bg-background/40", medium: "bg-background/65", strong: "bg-background/85" } as const;

export type OrbitPrefs = {
  /** "photo" shows the person's own picture. */
  wallpaper: (typeof WALLPAPERS)[number][0] | "photo";
  icons: (typeof ICON_STYLES)[number][0];
  shape: (typeof ICON_SHAPES)[number][0];
  iconSize: Size;
  textSize: Size;
  accent: (typeof ACCENTS)[number][0];
  names: (typeof APP_NAMES)[number][0];
  spacing: (typeof SPACINGS)[number][0];
  rail: (typeof RAIL_SIZES)[number][0];
  dim: (typeof DIMS)[number][0];
  /** A data address, or null when none was chosen. */
  photo: string | null;
  /** Who made it, when it came from online. */
  credit: PhotoCredit | null;
  /** The apps kept in the Dock, in order. */
  dock: AppId[];
};

export const DEFAULT_PREFS: OrbitPrefs = { wallpaper: "none", icons: "colour", shape: "squircle", iconSize: "medium", textSize: "medium", accent: "tara", names: "shown", spacing: "normal", rail: "normal", dim: "medium", photo: null, credit: null, dock: [...DEFAULT_DOCK] };

const KEY = "tara:v2:orbit-prefs";

const oneOf = <T extends string>(options: readonly (readonly [T, string])[], value: unknown, otherwise: T) =>
  options.find(([id]) => id === value)?.[0] ?? otherwise;

/** Reads what was saved. It may come from another version, so anything unknown becomes the default. */
export function parsePrefs(text: string | null): OrbitPrefs {
  let saved: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(text ?? "{}");
    if (value && typeof value === "object") saved = value as Record<string, unknown>;
  } catch { /* not ours: start over */ }
  // Only a picture made here: never an address that would be fetched from somewhere else.
  const photo = typeof saved.photo === "string" && saved.photo.startsWith("data:image/") ? saved.photo : null;
  return {
    wallpaper: saved.wallpaper === "photo" && photo ? "photo" : oneOf(WALLPAPERS, saved.wallpaper, DEFAULT_PREFS.wallpaper),
    icons: oneOf(ICON_STYLES, saved.icons, DEFAULT_PREFS.icons),
    shape: oneOf(ICON_SHAPES, saved.shape, DEFAULT_PREFS.shape),
    iconSize: oneOf(SIZES, saved.iconSize, DEFAULT_PREFS.iconSize),
    textSize: oneOf(SIZES, saved.textSize, DEFAULT_PREFS.textSize),
    accent: oneOf(ACCENTS, saved.accent, DEFAULT_PREFS.accent),
    names: oneOf(APP_NAMES, saved.names, DEFAULT_PREFS.names),
    spacing: oneOf(SPACINGS, saved.spacing, DEFAULT_PREFS.spacing),
    rail: oneOf(RAIL_SIZES, saved.rail, DEFAULT_PREFS.rail),
    dim: oneOf(DIMS, saved.dim, DEFAULT_PREFS.dim),
    photo,
    credit: photo ? parseCredit(saved.credit) : null,
    // An empty Dock is a choice; a missing or broken one is not.
    dock: Array.isArray(saved.dock) ? [...new Set(saved.dock.filter(isApp))].slice(0, DOCK_MAX) : [...DEFAULT_DOCK],
  };
}

let current: OrbitPrefs | null = null;
const listeners = new Set<() => void>();

function read() {
  if (!current) {
    try {
      current = parsePrefs(localStorage.getItem(KEY));
    } catch {
      current = DEFAULT_PREFS;
    }
  }
  return current;
}

function subscribe(listen: () => void) {
  listeners.add(listen);
  return () => void listeners.delete(listen);
}

/** False when the browser would not keep it; it still applies for this visit. */
export function setOrbitPrefs(next: OrbitPrefs) {
  current = next;
  listeners.forEach((listen) => listen());
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

export const useOrbitPrefs = () => useSyncExternalStore(subscribe, read, () => DEFAULT_PREFS);
