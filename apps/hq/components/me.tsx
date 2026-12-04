"use client";

import { createContext, useContext } from "react";

import type { Me, Permission } from "@/lib/api";

// Who is signed in. A context, because every page needs it and the shell has already asked.
export const MeContext = createContext<Me | null>(null);

export function useMe() {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe needs the HQ shell");
  return { ...me, can: (permission: Permission) => me.owner || me.permissions.includes(permission) };
}
