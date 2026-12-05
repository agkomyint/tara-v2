/** The workspace's places not rebuilt in v2 yet, in sidebar order. A rebuilt one is an Orbit app instead. */
export const workspaceNav = [
  { href: "/gather", label: "Gather" },
  { href: "/bag", label: "Bag" },
  { href: "/leaderboard", label: "Leaderboard" },
] as const;

/** Pages that say "not moved yet": the sidebar's, plus ones the site already links to. */
export const notMovedPages: readonly { href: string; label: string }[] = [
  ...workspaceNav,
  { href: "/calendar", label: "Calendar" },
  { href: "/reviews", label: "Reviews" },
  { href: "/messages", label: "Messages" },
  { href: "/spaces", label: "Spaces" },
  { href: "/bag/store", label: "Shop" },
];
