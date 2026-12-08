"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { SETTINGS_SECTIONS, SettingsDialog, type SettingsSectionId } from "@/components/settings/settings-dialog";

const IDS = new Set<string>(SETTINGS_SECTIONS.map(({ id }) => id));

/** Opens the settings dialog whenever the address carries `?settings=<section>`, from any workspace page. */
export function SettingsDialogHost() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const raw = params.get("settings");
  const section = raw !== null && IDS.has(raw) ? (raw as SettingsSectionId) : null;

  const close = useCallback(() => {
    const next = new URLSearchParams(params.toString());
    next.delete("settings");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [params, pathname, router]);

  if (!section) return null;
  // Keyed so that a deep link to another section starts there.
  return <SettingsDialog key={section} defaultSection={section} open onOpenChange={(open) => { if (!open) close(); }} />;
}
