/** The workspace's places, in sidebar order. None of these screens is rebuilt in v2 yet. */
export const workspaceNav = [
  { href: "/messages", label: "Messages" },
  { href: "/gather", label: "Gather" },
  { href: "/calendar", label: "Calendar" },
  { href: "/bag", label: "Bag" },
  { href: "/reviews", label: "Reviews" },
  { href: "/leaderboard", label: "Leaderboard" },
] as const;

/** Pages that say "not moved yet": the sidebar's, plus ones the site already links to. */
export const notMovedPages: readonly { href: string; label: string }[] = [
  ...workspaceNav,
  { href: "/spaces", label: "Spaces" },
  { href: "/bag/store", label: "Shop" },
];
