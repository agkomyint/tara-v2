import type { ActionShow } from "@tara/sdk";
import { create } from "zustand";

import { EMPTY_VIEW, type AppId, type OrbitView } from "@/lib/orbit/apps";
import { MAX_PICTURES, type Picture } from "@/lib/pictures";

export type { AppId };

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const OPEN_KEY = "tara:v2:panel";
/** Session storage, so pictures survive the trip to Google and back, and go when the tab does. */
const ATTACHED_KEY = "tara:v2:attached";

/** `tabs`, `active`, `artifact`, `space`, `thread` and `item` are the view of the session being looked at. */
export type PanelState = OrbitView & {
  open: boolean;
  /** Whether `open` has been read from what was saved. Until then Orbit only holds its place. */
  ready: boolean;
  /** Null is a session not started yet. */
  session: string | null;
  /** The views of sessions seen on this visit. */
  kept: Record<string, OrbitView | undefined>;
  /** Pictures going with the next message. */
  attached: Picture[];
  /** Pictures added on this visit. */
  library: Picture[];
  /** What is on the paint canvas, kept while the panel is shut. */
  painting: string | null;
  /** Goes up when artifacts, Spaces, messages, the calendar or reviews changed, so lists are read again. */
  changed: number;
  /** Artifacts changed and have not been looked at: shown as a dot. */
  unseen: boolean;
  /** Opens by default on a wide screen unless it was shut there; a small screen starts shut. */
  init: (wide: boolean) => void;
  /** Only a wide screen's choice is remembered: on a small one the panel covers the chat. */
  setOpen: (open: boolean, wide: boolean) => void;
  /** Switches to a session's view; a new session starts empty. */
  enter: (session: string | null) => void;
  /** The new session got its id: what is open is now its. */
  adopt: (session: string | null) => void;
  restore: (view: OrbitView) => void;
  launch: (app: AppId) => void;
  home: () => void;
  closeTab: (app: AppId) => void;
  /** False when the message already has as many as it can. */
  attach: (picture: Picture) => boolean;
  detach: (id: string) => void;
  setAttached: (pictures: Picture[]) => void;
  keep: (picture: Picture) => void;
  drop: (id: string) => void;
  paintOn: (url: string) => void;
  setPainting: (url: string | null) => void;
  setArtifact: (id: string | null) => void;
  /** Opens the artifacts app on one of them. */
  showArtifact: (id: string) => void;
  /** Tara made or changed one: its tab appears without taking over what is shown. */
  artifactsChanged: () => void;
  setSpace: (slug: string | null) => void;
  /** Tara made or changed one: its tab appears without taking over what is shown. */
  spacesChanged: () => void;
  setThread: (id: string | null) => void;
  /** Tara wrote or filed something: the tab appears without taking over what is shown. */
  messagesChanged: () => void;
  /** Tara changed an event or a task: the tab appears without taking over what is shown. */
  calendarChanged: () => void;
  setItem: (item: string | null) => void;
  /** Tara posted or changed a review: the tab appears without taking over what is shown. */
  reviewsChanged: () => void;
  /** Tara's action says to open this. A narrow screen is not covered: the app is ready when Orbit is opened. */
  reveal: (show: ActionShow, wide: boolean) => void;
  /** Forgets everything made here, on sign-out. */
  reset: () => void;
};

export const viewOf = ({ tabs, active, artifact, space, thread, item }: OrbitView): OrbitView => ({ tabs, active, artifact, space, thread, item });

export function createPanelStore(local: () => Storage | undefined, session: () => Storage | undefined) {
  const quietly = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch {
      return undefined;
    }
  };

  return create<PanelState>()((set, get) => {
    const setAttached = (attached: Picture[]) => {
      set({ attached });
      // A full store only means the pictures will not survive a reload.
      quietly(() => (attached.length ? session()?.setItem(ATTACHED_KEY, JSON.stringify(attached)) : session()?.removeItem(ATTACHED_KEY)));
    };

    return {
      ...EMPTY_VIEW,
      open: false,
      ready: false,
      session: null,
      kept: {},
      attached: [],
      library: [],
      painting: null,
      changed: 0,
      unseen: false,
      init: (wide) => {
        const saved = quietly(() => JSON.parse(session()?.getItem(ATTACHED_KEY) ?? "[]") as Picture[]) ?? [];
        const attached = get().attached.length ? get().attached : saved;
        set({
          ready: true,
          open: wide && quietly(() => local()?.getItem(OPEN_KEY)) !== "shut",
          attached,
          library: [...get().library, ...attached.filter((picture) => !get().library.some((other) => other.id === picture.id))],
        });
      },
      setOpen: (open, wide) => {
        set({ open, unseen: open && get().active === "artifacts" ? false : get().unseen });
        if (wide) quietly(() => local()?.setItem(OPEN_KEY, open ? "open" : "shut"));
      },
      enter: (session) => {
        const state = get();
        if (state.session === session) return;
        const kept = state.session ? { ...state.kept, [state.session]: viewOf(state) } : state.kept;
        set({ ...((session && kept[session]) || EMPTY_VIEW), session, kept, unseen: false });
      },
      adopt: (session) => set({ session }),
      restore: (view) => set(viewOf(view)),
      launch: (app) => set({ active: app, tabs: get().tabs.includes(app) ? get().tabs : [...get().tabs, app], unseen: app === "artifacts" ? false : get().unseen }),
      home: () => set({ active: null }),
      closeTab: (app) => {
        const tabs = get().tabs.filter((other) => other !== app);
        set({ tabs, active: get().active === app ? (tabs.at(-1) ?? null) : get().active });
      },
      attach: (picture) => {
        const { attached } = get();
        if (attached.some((other) => other.id === picture.id)) return true;
        if (attached.length >= MAX_PICTURES) return false;
        setAttached([...attached, picture]);
        return true;
      },
      detach: (id) => setAttached(get().attached.filter((picture) => picture.id !== id)),
      setAttached,
      keep: (picture) => set({ library: [picture, ...get().library.filter((other) => other.id !== picture.id)] }),
      drop: (id) => {
        set({ library: get().library.filter((picture) => picture.id !== id) });
        get().detach(id);
      },
      paintOn: (url) => {
        set({ painting: url });
        get().launch("paint");
      },
      setPainting: (painting) => set({ painting }),
      setArtifact: (artifact) => set({ artifact }),
      showArtifact: (artifact) => {
        set({ artifact });
        get().launch("artifacts");
      },
      artifactsChanged: () => {
        const { tabs, active, open, changed } = get();
        set({
          changed: changed + 1,
          tabs: tabs.includes("artifacts") ? tabs : [...tabs, "artifacts"],
          unseen: !(open && active === "artifacts"),
        });
      },
      setSpace: (space) => set({ space }),
      spacesChanged: () => {
        const { tabs, changed } = get();
        set({ changed: changed + 1, tabs: tabs.includes("spaces") ? tabs : [...tabs, "spaces"] });
      },
      setThread: (thread) => set({ thread }),
      messagesChanged: () => {
        const { tabs, changed } = get();
        set({ changed: changed + 1, tabs: tabs.includes("messages") ? tabs : [...tabs, "messages"] });
      },
      calendarChanged: () => {
        const { tabs, changed } = get();
        set({ changed: changed + 1, tabs: tabs.includes("calendar") ? tabs : [...tabs, "calendar"] });
      },
      setItem: (item) => set({ item }),
      reviewsChanged: () => {
        const { tabs, changed } = get();
        set({ changed: changed + 1, tabs: tabs.includes("reviews") ? tabs : [...tabs, "reviews"] });
      },
      reveal: ({ app, id }, wide) => {
        // Anything else is from a newer server.
        if (app === "spaces" && id && id.length <= 60) set({ space: id });
        else if (app === "messages" && id && id.length <= 36) set({ thread: id });
        // No id is the person's own list.
        else if (app === "reviews" && id.length <= 120) set({ item: id });
        // The calendar shows the whole month: no one thing to select.
        else if (app !== "calendar") return;
        get().launch(app);
        if (wide) set({ open: true });
      },
      reset: () => {
        setAttached([]);
        set({ ...EMPTY_VIEW, session: null, kept: {}, library: [], painting: null, unseen: false });
      },
    };
  });
}

export const usePanelStore = createPanelStore(
  () => (typeof window === "undefined" ? undefined : window.localStorage),
  () => (typeof window === "undefined" ? undefined : window.sessionStorage),
);

/** Matches the `lg` breakpoint, below which the panel covers the chat. */
export const isWide = () => window.matchMedia("(min-width: 1024px)").matches;
