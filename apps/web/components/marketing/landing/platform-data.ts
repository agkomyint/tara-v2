/**
 * Every fact on the landing page lives here so it can be checked in one place.
 * Each line must be true of the code today. Do not add numbers that cannot be checked.
 */
export const platformUrl = "https://platform.taraspace.space";

export type Partner = { key: string; name: string; program: string; joined: string; joinedLabel: string; href: string };

/** Programs TaraSpace belongs to. `joined` is an ISO date; `joinedLabel` is what visitors read. */
export const partners: Partner[] = [
  {
    key: "nvidia-inception", name: "NVIDIA", program: "NVIDIA Inception Program",
    joined: "2026-05-09", joinedLabel: "9 May 2026", href: "https://www.nvidia.com/en-us/startups/",
  },
];

export const founder = {
  website: "https://aungkomyint.site",
  name: "Aungkomyint",
  role: "Solo founder",
  github: "https://github.com/agkomyint",
  x: "https://x.com/itsrealakm",
  linkedin: "https://www.linkedin.com/in/akm3/",
  email: "aungkomyint@taraspace.space",
  xHandle: "@itsrealakm",
};


export type ExploreIcon = "people" | "messages" | "social" | "booking" | "meet" | "mail";
export type ExploreItem = { key: string; icon: ExploreIcon; title: string; body: string; href: string; linkLabel: string };

/** What a signed-in member can do beyond the three main features. Every href is a real page of this app. */
export const explore: ExploreItem[] = [
  { key: "people", icon: "people", title: "Be found", body: "Make a profile with your handle and what you do, and find other members by what they work on.", href: "/people", linkLabel: "Find people" },
  { key: "messages", icon: "messages", title: "Send a message", body: "Write to anyone. First messages from strangers wait in Requests until you accept, and you can block or report.", href: "/messages", linkLabel: "Open Messages" },
  { key: "social", icon: "social", title: "Meet someone new", body: "Drop into an open 30-minute video call on a topic, host your own, or let Tara match you with people who fit what you are building.", href: "/gather", linkLabel: "Open Gather" },
  { key: "booking", icon: "booking", title: "Let people book you", body: "Set your hours and share one link. Booked times land on both calendars with a Meet room.", href: "/calendar/booking", linkLabel: "Set up booking" },
  { key: "meet", icon: "meet", title: "Start a video room", body: "A room with video, voice, screen sharing and chat for up to four people. Share the link and talk.", href: "/meet", linkLabel: "Start a room" },
  { key: "mail", icon: "mail", title: "Give your Space an email", body: "Ask Tara for an address like yourspace@mail.taraspace.space and read its mail in webmail with one click.", href: "/chat", linkLabel: "Ask Tara" },
];

export type OrbitApp = { name: string; icon: "notes" | "calendar" | "messages" | "spaces" | "artifacts" | "pictures" | "paint" | "linux" };

/** Apps that open in Orbit today (`lib/orbit/apps.ts`). */
export const orbitApps: OrbitApp[] = [
  { name: "Notes", icon: "notes" },
  { name: "Calendar", icon: "calendar" },
  { name: "Messages", icon: "messages" },
  { name: "Spaces", icon: "spaces" },
  { name: "Artifacts", icon: "artifacts" },
  { name: "Pictures", icon: "pictures" },
  { name: "Paint", icon: "paint" },
  { name: "Linux", icon: "linux" },
];

export type ProviderItem = { name: string; icon: "models" | "search" | "compute" | "connectors" | "gateway"; body: string; href: string };

/** The providers Tara works through, each matching a docs page. */
export const providers: ProviderItem[] = [
  { name: "Models", icon: "models", body: "One OpenAI-compatible API for chat, embeddings, images and speech.", href: "/docs/providers/models" },
  { name: "Search", icon: "search", body: "Web search for Tara and for your own programs, paid per search.", href: "/docs/providers/search" },
  { name: "Compute", icon: "compute", body: "Sandboxes billed by the second, and servers rented by the month.", href: "/docs/providers/compute" },
  { name: "Connectors", icon: "connectors", body: "Sign in to GitHub or Vercel once, and Tara can work there for you.", href: "/docs/providers/connectors" },
  { name: "Your own gateway", icon: "gateway", body: "Send chat to another OpenAI-compatible gateway, billed by them.", href: "/docs/providers/bring-your-own" },
];
