/**
 * Every fact on the landing page lives here so it can be checked in one place.
 * Release counts and versions come from each project's GitHub releases page.
 * Platform facts come from the AKM Router README. Do not add numbers that cannot be checked.
 */
export const factsAsOf = "November 2026";
export const platformUrl = "https://platform.taraspace.space";

export type LedgerStatus = "live" | "preview" | "public" | "private";

export const statusLabels: Record<LedgerStatus, string> = {
  live: "Production",
  preview: "Preview",
  public: "Public source",
  private: "Private",
};

export type LedgerEntry = {
  key: string;
  name: string;
  summary: string;
  status: LedgerStatus;
  /** Something a visitor can verify without trusting this page. */
  evidence: string;
  mark: string;
  href?: string;
  hrefLabel?: string;
};

export const ledger: LedgerEntry[] = [
  {
    key: "taraspace", name: "TaraSpace", status: "live",
    summary: "The research workspace. Today it is a chat with Tara that keeps your conversations.",
    evidence: "Sign in and use it. No waitlist.",
    mark: "/brand/platform/mark-taraspace.svg", href: "/chat", hrefLabel: "Open the workspace",
  },
  {
    key: "platform", name: "TaraSpace Platform", status: "preview",
    summary: "One API key for the Tara model tiers, with routing, failover and metering.",
    evidence: "Accounts are created by hand during the preview.",
    mark: "/brand/platform/mark-taraspace.svg", href: platformUrl, hrefLabel: "Open Platform",
  },
  {
    key: "pentool", name: "Pentool", status: "public",
    summary: "Vector design for agents and people: one Rust binary, a CLI and a local editor.",
    evidence: "40 releases since October 2026, latest v0.28. The figures on this page were drawn with it.",
    mark: "/brand/platform/mark-pentool.svg", href: "https://github.com/agkomyint/pentoolgg", hrefLabel: "Read the source",
  },
  {
    key: "taraference", name: "Taraference", status: "public",
    summary: "A Rust and CUDA engine that runs LLMs, embeddings, vision and speech models on one NVIDIA GPU.",
    evidence: "14 releases since July 2026, latest v0.6.",
    mark: "/brand/platform/mark-taraference.svg", href: "https://github.com/agkomyint/taraference", hrefLabel: "Read the source",
  },
  {
    key: "kest", name: "Kest", status: "public",
    summary: "A research team in your terminal: agents that search, read, critique and verify.",
    evidence: "4 releases since October 2026, latest v0.4.",
    mark: "/brand/platform/mark-kest.svg", href: "https://github.com/agkomyint/kest", hrefLabel: "Read the source",
  },
  {
    key: "argus", name: "Argus", status: "public",
    summary: "Turns sensor, camera and file data into datasets, charts, alerts and APIs.",
    evidence: "2 releases since October 2026, latest v0.2.",
    mark: "/brand/platform/mark-argus.svg", href: "https://github.com/agkomyint/argus", hrefLabel: "Read the source",
  },
  {
    key: "lsi", name: "LSI", status: "private",
    summary: "Research records and a registry of open questions, with an API for agents.",
    evidence: "An MVP that is not available yet. This row will change when it is.",
    mark: "/brand/platform/mark-lsi.svg",
  },
];

export type Partner = { key: string; name: string; program: string; joined: string; joinedLabel: string; href: string };

/** Programs TaraSpace belongs to. `joined` is an ISO date; `joinedLabel` is what visitors read. */
export const partners: Partner[] = [
  {
    key: "nvidia-inception", name: "NVIDIA", program: "NVIDIA Inception Program",
    joined: "2026-05-09", joinedLabel: "9 May 2026", href: "https://www.nvidia.com/en-us/startups/",
  },
];

export type StackItem = { name: string; href?: string };
export type StackLayer = { layer: string; job: string; items: StackItem[] };

/** How the pieces fit: one row per job in a piece of research. Unlinked items are not open to visitors. */
export const stack: StackLayer[] = [
  { layer: "Ask", job: "Where a question starts", items: [{ name: "TaraSpace", href: "/chat" }, { name: "Kest", href: "https://github.com/agkomyint/kest" }] },
  { layer: "Know", job: "Sources of answers", items: [{ name: "Spaces", href: "/spaces" }, { name: "LSI" }] },
  { layer: "Collect", job: "Getting data in", items: [{ name: "Argus", href: "https://github.com/agkomyint/argus" }, { name: "Receipts" }, { name: "Community reports" }] },
  { layer: "Run", job: "Models and compute", items: [{ name: "Platform", href: platformUrl }, { name: "Taraference", href: "https://github.com/agkomyint/taraference" }] },
  { layer: "Make", job: "Producing the result", items: [{ name: "Pentool", href: "https://github.com/agkomyint/pentoolgg" }] },
];

export type TaraModel ={ id: string; name: string; builtFor: string; input: string; output: string };

/** Tiers and preview prices (USD per million tokens) mirror AKM Router's config/routes.json. */
export const taraModels: TaraModel[] = [
  { id: "tara/speed", name: "Tara Speed", builtFor: "Quick answers, summaries and high-volume jobs", input: "0.20", output: "0.80" },
  { id: "tara/mid", name: "Tara Mid", builtFor: "Analysis, planning and everyday reasoning", input: "1.00", output: "4.00" },
  { id: "tara/high", name: "Tara High", builtFor: "Writing and debugging code", input: "2.00", output: "8.00" },
  { id: "tara/super", name: "Tara Super", builtFor: "Synthesis across long, complex material", input: "4.00", output: "16.00" },
  { id: "tara/max", name: "Tara Max", builtFor: "The hardest reasoning and decisions", input: "8.00", output: "32.00" },
];

export const platformWorks: { title: string; body: string }[] = [
  {
    title: "It speaks the API you already use",
    body: "Chat Completions and Models, with streaming. Point the OpenAI SDK at it and change two lines. Tools and structured output pass through where the model supports them.",
  },
  {
    title: "A failing route is not your problem",
    body: "Each tier is a route, not a single model. Routes are ordered by live health, and one that fails three times in a row is taken out of rotation while the next one answers.",
  },
  {
    title: "Every credit is accounted for",
    body: "One credit is one US dollar, metered to a thousandth. Every movement is written to an append-only ledger, and a request that fails is refunded.",
  },
  {
    title: "Your prompts are not logged",
    body: "Request logs keep metadata only: model, latency, tokens and cost. Prompts, responses and credentials are never stored in them.",
  },
];

export const platformLimits: string[] = [
  "Chat Completions and Models only. No embeddings, images, audio or files API yet.",
  "No public sign-up. Accounts are created by TaraSpace or an approved distributor.",
  "It is a preview. I am still hardening it before opening it to everyone.",
];

export const examplePrompts: string[] = [
  "Explain speculative decoding and when it actually helps.",
  "Plan a literature review on low-cost air quality sensors.",
  "Compare quantization methods for running an LLM on one GPU.",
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
