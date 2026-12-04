/** Personal appearance: accent color, corner roundness and font. Stored in this browser only. */

export const APPEARANCE_KEY = "tara:v2:appearance";

export type AccentId = "default" | "ember" | "blue" | "green" | "violet" | "rose" | "amber";
export type PaletteId = "cocoa" | "midnight" | "forest" | "dusk" | "ocean" | "clay" | "blossom" | "slate";
export type RadiusId = "sharp" | "subtle" | "soft" | "round";
export type FontId = "default" | "system" | "serif";

export type Appearance = { accent: AccentId; palette: PaletteId; radius: RadiusId; font: FontId };

export const DEFAULT_APPEARANCE: Appearance = { accent: "default", palette: "cocoa", radius: "soft", font: "default" };

export type AccentPreset = { id: Exclude<AccentId, "default">; label: string; swatch: string };

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: "ember", label: "Ember", swatch: "#F0A272" },
  { id: "blue", label: "Blue", swatch: "#3457D5" },
  { id: "green", label: "Green", swatch: "#1F9D66" },
  { id: "violet", label: "Violet", swatch: "#7C6CF0" },
  { id: "rose", label: "Rose", swatch: "#E5638C" },
  { id: "amber", label: "Amber", swatch: "#C88A3D" },
];

export type PalettePreset = { id: Exclude<PaletteId, "cocoa">; label: string; swatch: string };

export const PALETTE_OPTIONS: PalettePreset[] = [
  { id: "midnight", label: "Midnight", swatch: "linear-gradient(135deg, #0A0F1C 50%, #F5F7FC 50%)" },
  { id: "forest", label: "Forest", swatch: "linear-gradient(135deg, #0B130E 50%, #F4F7F3 50%)" },
  { id: "dusk", label: "Dusk", swatch: "linear-gradient(135deg, #130F18 50%, #F7F4FA 50%)" },
  { id: "ocean", label: "Ocean", swatch: "linear-gradient(135deg, #081417 50%, #F0F7F6 50%)" },
  { id: "clay", label: "Clay", swatch: "linear-gradient(135deg, #17100C 50%, #FAF4ED 50%)" },
  { id: "blossom", label: "Blossom", swatch: "linear-gradient(135deg, #180F14 50%, #FBF3F6 50%)" },
  { id: "slate", label: "Slate", swatch: "linear-gradient(135deg, #101114 50%, #F4F4F5 50%)" },
];

export const RADIUS_OPTIONS: Array<{ id: RadiusId; label: string; value: string }> = [
  { id: "sharp", label: "Sharp", value: "0rem" },
  { id: "subtle", label: "Subtle", value: "0.375rem" },
  { id: "soft", label: "Soft", value: "0.5rem" },
  { id: "round", label: "Round", value: "0.875rem" },
];

export const FONT_OPTIONS: Array<{ id: FontId; label: string; hint: string; stack: string | null }> = [
  { id: "default", label: "Default", hint: "Geist", stack: null },
  {
    id: "system",
    label: "System",
    hint: "San Francisco, Segoe UI, Roboto",
    stack: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`,
  },
  {
    id: "serif",
    label: "Serif",
    hint: "Charter, Georgia",
    stack: `Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif`,
  },
];

/** Dark cocoa text on light accents, white on dark ones, so the accent button reads in both themes. */
export function foregroundFor(accent: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(accent.trim());
  if (!match) return "#FFFFFF";
  const rgb = [0, 2, 4].map((at) => {
    const channel = parseInt(match[1].slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return luminance > 0.35 ? "#2A140B" : "#FFFFFF";
}

const ACCENT_IDS: AccentId[] = ["default", ...ACCENT_PRESETS.map((preset) => preset.id)];
const PALETTE_IDS: PaletteId[] = ["cocoa", ...PALETTE_OPTIONS.map((preset) => preset.id)];
const RADIUS_IDS: RadiusId[] = RADIUS_OPTIONS.map((option) => option.id);
const FONT_IDS: FontId[] = FONT_OPTIONS.map((option) => option.id);

/** Whatever is stored, validated back to something the UI can apply. Never throws. */
export function parseAppearance(raw: unknown): Appearance {
  const stored = raw as Partial<Appearance> | null;
  return {
    accent: stored && ACCENT_IDS.includes(stored.accent as AccentId) ? (stored.accent as AccentId) : DEFAULT_APPEARANCE.accent,
    palette: stored && PALETTE_IDS.includes(stored.palette as PaletteId) ? (stored.palette as PaletteId) : DEFAULT_APPEARANCE.palette,
    radius: stored && RADIUS_IDS.includes(stored.radius as RadiusId) ? (stored.radius as RadiusId) : DEFAULT_APPEARANCE.radius,
    font: stored && FONT_IDS.includes(stored.font as FontId) ? (stored.font as FontId) : DEFAULT_APPEARANCE.font,
  };
}

export function loadAppearance(storage?: Pick<globalThis.Storage, "getItem">): Appearance {
  try {
    const raw = storage?.getItem(APPEARANCE_KEY) ?? (typeof window === "undefined" ? null : window.localStorage.getItem(APPEARANCE_KEY));
    return parseAppearance(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

/** Browser store for the settings page: reads once, notifies on change. No React state needed. */
let current: Appearance | null = null;
const listeners = new Set<() => void>();

function snapshot(): Appearance {
  if (!current) current = loadAppearance();
  return current;
}

function snapshotServer(): Appearance {
  return DEFAULT_APPEARANCE;
}

export function subscribeAppearance(notify: () => void): () => void {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

export function getAppearanceSnapshot(): Appearance {
  return snapshot();
}

export function getAppearanceServerSnapshot(): Appearance {
  return snapshotServer();
}

function persist(next: Appearance) {
  current = next;
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify(next));
  } catch {
    /* private mode: the look lasts for this tab only */
  }
  applyAppearance(next);
  for (const notify of listeners) notify();
}

export function setStoredAppearance(next: Appearance) {
  if (typeof window === "undefined") return;
  persist(next);
}

export function resetStoredAppearance() {
  if (typeof window === "undefined") return;
  current = DEFAULT_APPEARANCE;
  try {
    window.localStorage.removeItem(APPEARANCE_KEY);
  } catch {
    /* ignore */
  }
  applyAppearance(DEFAULT_APPEARANCE);
  for (const notify of listeners) notify();
}

/** CSS variables for a custom accent, or empty when the themes keep their own. */
export function accentVariables(id: AccentId): Record<string, string> {
  if (id === "default") return {};
  const swatch = ACCENT_PRESETS.find((preset) => preset.id === id)?.swatch ?? ACCENT_PRESETS[0].swatch;
  const foreground = foregroundFor(swatch);
  return {
    "--accent": swatch,
    "--accent-foreground": foreground,
    "--ring": swatch,
    "--sidebar-primary": swatch,
    "--sidebar-primary-foreground": foreground,
    "--sidebar-ring": swatch,
    "--chart-1": swatch,
  };
}

function radiusValue(id: RadiusId): string {
  return RADIUS_OPTIONS.find((option) => option.id === id)?.value ?? "0.5rem";
}

function fontStack(id: FontId): string | null {
  return FONT_OPTIONS.find((option) => option.id === id)?.stack ?? null;
}

/** Applies the look to the page. Custom choices win over the theme classes; defaults clear them. */
export function applyAppearance(appearance: Appearance, root: HTMLElement = document.documentElement) {
  for (const [name, value] of Object.entries(accentVariables(appearance.accent))) root.style.setProperty(name, value);
  if (appearance.accent === "default") {
    for (const name of Object.keys(accentVariables("ember"))) root.style.removeProperty(name);
  }
  if (appearance.palette === "cocoa") root.removeAttribute("data-palette");
  else root.setAttribute("data-palette", appearance.palette);
  root.style.setProperty("--radius", radiusValue(appearance.radius));
  const stack = fontStack(appearance.font);
  if (stack) root.style.setProperty("--font-geist-sans", stack);
  else root.style.removeProperty("--font-geist-sans");
}

/**
 * Runs before first paint (inline in the layout) so a saved look does not flash.
 * Single-sourced from the tables above; reads the same storage key.
 */
export function appearanceBootScript(): string {
  const accents = Object.fromEntries(ACCENT_PRESETS.map((preset) => [preset.id, preset.swatch]));
  const palettes = PALETTE_OPTIONS.map((preset) => preset.id);
  const radii = Object.fromEntries(RADIUS_OPTIONS.map((option) => [option.id, option.value]));
  const fonts = Object.fromEntries(FONT_OPTIONS.map((option) => [option.id, option.stack]));
  return `try{var a=JSON.parse(localStorage.getItem(${JSON.stringify(APPEARANCE_KEY)})||"{}"),r=document.documentElement;var accents=${JSON.stringify(accents)};var palettes=${JSON.stringify(palettes)};var radii=${JSON.stringify(radii)};var fonts=${JSON.stringify(fonts)};function fg(h){var m=/^#([0-9a-f]{6})$/i.exec((h||"").trim());if(!m)return"#FFFFFF";var c=[0,2,4].map(function(i){var v=parseInt(m[1].slice(i,i+2),16)/255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)});return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]>0.35?"#2A140B":"#FFFFFF"}if(accents[a.accent]){var f=fg(accents[a.accent]);var v={"--accent":accents[a.accent],"--accent-foreground":f,"--ring":accents[a.accent],"--sidebar-primary":accents[a.accent],"--sidebar-primary-foreground":f,"--sidebar-ring":accents[a.accent],"--chart-1":accents[a.accent]};for(var k in v)r.style.setProperty(k,v[k])}if(palettes.indexOf(a.palette)>=0)r.setAttribute("data-palette",a.palette);if(radii[a.radius])r.style.setProperty("--radius",radii[a.radius]);else r.style.setProperty("--radius","0.5rem");if(fonts[a.font])r.style.setProperty("--font-geist-sans",fonts[a.font])}catch(e){}`;
}
