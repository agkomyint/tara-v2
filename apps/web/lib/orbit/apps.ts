/** What an Orbit app is, and what a session remembers about the ones it has open. */
import { AudioWaveform, Backpack, Blocks, Brush, CalendarDays, Images, DoorOpen, Mail, NotebookPen, Settings, SquareTerminal, Star, type LucideIcon } from "lucide-react";

export type AppId = "artifacts" | "messages" | "calendar" | "reviews" | "spaces" | "bag" | "paint" | "pictures" | "notes" | "linux" | "settings" | "noise";

export type OrbitApp = {
  name: string;
  note: string;
  icon: LucideIcon;
  /** Signed out it only shows the way to sign in. */
  needsAccount: boolean;
};

export const ORBIT_APPS: Record<AppId, OrbitApp> = {
  artifacts: { name: "Artifacts", note: "Small apps Tara makes for you", icon: Blocks, needsAccount: true },
  messages: { name: "Messages", note: "Write to other members", icon: Mail, needsAccount: true },
  calendar: { name: "Calendar", note: "Events, invitations and tasks", icon: CalendarDays, needsAccount: true },
  reviews: { name: "Reviews", note: "What members think of places and things", icon: Star, needsAccount: true },
  spaces: { name: "Spaces", note: "Places to hold things and share them", icon: DoorOpen, needsAccount: false },
  bag: { name: "Bag", note: "Your credit and what you saved", icon: Backpack, needsAccount: true },
  pictures: { name: "Pictures", note: "Upload and ask about them", icon: Images, needsAccount: false },
  paint: { name: "Paint", note: "Draw, or mark up a photo", icon: Brush, needsAccount: false },
  notes: { name: "Notes", note: "Jot things down", icon: NotebookPen, needsAccount: false },
  linux: { name: "Unkernel Linux", note: "A Linux shell in your browser", icon: SquareTerminal, needsAccount: false },
  noise: { name: "Noise classifier", note: "Hear what is around you, on this device", icon: AudioWaveform, needsAccount: false },
  settings: { name: "Settings", note: "Wallpaper, icons and text size", icon: Settings, needsAccount: false },
};

export const APP_IDS = Object.keys(ORBIT_APPS) as AppId[];

/** Apps whose name or description holds what was typed, matches by name first. */
export function searchApps(query: string): AppId[] {
  const wanted = query.trim().toLowerCase();
  const inName = (app: AppId) => ORBIT_APPS[app].name.toLowerCase().includes(wanted);
  return APP_IDS.filter((app) => inName(app) || ORBIT_APPS[app].note.toLowerCase().includes(wanted))
    .sort((a, b) => Number(inName(b)) - Number(inName(a)));
}

/** What a session has open. It points at the apps' data and never holds it. */
export type OrbitView = {
  tabs: AppId[];
  /** Null shows the list of apps. */
  active: AppId | null;
  /** The artifact being looked at; null shows the list. */
  artifact: string | null;
  /** The Space being looked at, by its address; null shows the list. */
  space: string | null;
  /** The conversation being read; null shows the list. */
  thread: string | null;
  /** The reviewed thing being looked at; null shows everyone's reviews and "" your own. */
  item: string | null;
};

export const EMPTY_VIEW: OrbitView = { tabs: [], active: null, artifact: null, space: null, thread: null, item: null };

const isApp = (value: unknown): value is AppId => typeof value === "string" && Object.hasOwn(ORBIT_APPS, value);

/** Reads a saved view. It may come from an older or newer version, so anything unknown is dropped. */
export function parseView(saved: unknown): OrbitView {
  const view = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  const tabs = Array.isArray(view.tabs) ? [...new Set(view.tabs.filter(isApp))] : [];
  return {
    tabs,
    active: isApp(view.active) && tabs.includes(view.active) ? view.active : null,
    artifact: typeof view.artifact === "string" && view.artifact.length <= 64 ? view.artifact : null,
    space: typeof view.space === "string" && view.space.length <= 60 ? view.space : null,
    thread: typeof view.thread === "string" && view.thread.length <= 36 ? view.thread : null,
    item: typeof view.item === "string" && view.item.length <= 120 ? view.item : null,
  };
}
