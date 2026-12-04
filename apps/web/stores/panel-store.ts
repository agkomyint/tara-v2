import { create } from "zustand";

import { MAX_PICTURES, type Picture } from "@/lib/pictures";

export type AppId = "artifacts" | "bag" | "paint" | "pictures" | "notes";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const OPEN_KEY = "tara:v2:panel";
/** Session storage, so pictures survive the trip to Google and back, and go when the tab does. */
const ATTACHED_KEY = "tara:v2:attached";

export type PanelState = {
  open: boolean;
  tabs: AppId[];
  /** Null shows the list of apps. */
  active: AppId | null;
  /** Pictures going with the next message. */
  attached: Picture[];
  /** Pictures added on this visit. */
  library: Picture[];
  /** What is on the paint canvas, kept while the panel is shut. */
  painting: string | null;
  /** The artifact being looked at; null shows the list. */
  artifact: string | null;
  /** Goes up when artifacts changed, so lists are read again. */
  changed: number;
  /** Artifacts changed and have not been looked at: shown as a dot. */
  unseen: boolean;
  /** Opens by default on a wide screen unless it was shut there; a small screen starts shut. */
  init: (wide: boolean) => void;
  /** Only a wide screen's choice is remembered: on a small one the panel covers the chat. */
  setOpen: (open: boolean, wide: boolean) => void;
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
  /** Forgets everything made here, on sign-out. */
  reset: () => void;
};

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
      open: false,
      tabs: [],
      active: null,
      attached: [],
      library: [],
      painting: null,
      artifact: null,
      changed: 0,
      unseen: false,
      init: (wide) => {
        const saved = quietly(() => JSON.parse(session()?.getItem(ATTACHED_KEY) ?? "[]") as Picture[]) ?? [];
        const attached = get().attached.length ? get().attached : saved;
        set({
          open: wide && quietly(() => local()?.getItem(OPEN_KEY)) !== "shut",
          attached,
          library: [...get().library, ...attached.filter((picture) => !get().library.some((other) => other.id === picture.id))],
        });
      },
      setOpen: (open, wide) => {
        set({ open, unseen: open && get().active === "artifacts" ? false : get().unseen });
        if (wide) quietly(() => local()?.setItem(OPEN_KEY, open ? "open" : "shut"));
      },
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
      reset: () => {
        setAttached([]);
        set({ library: [], painting: null, tabs: [], active: null, artifact: null, unseen: false });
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
