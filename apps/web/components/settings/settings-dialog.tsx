"use client";

import Link from "next/link";
import { useState } from "react";
import { Gauge, KeyRound, MessagesSquare, Plug, SlidersHorizontal, UserRound } from "lucide-react";

import { AccountSection } from "@/components/settings/account-section";
import { ApiKeysSection } from "@/components/settings/api-keys-section";
import { AppearanceSection } from "@/components/settings/appearance-section";
import { ChatStyleSection } from "@/components/settings/chat-style-section";
import { McpSection } from "@/components/settings/mcp-section";
import { UsageSection } from "@/components/settings/usage-section";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useViewer } from "@/hooks/use-viewer";

export type SettingsSectionId =
  | "account"
  | "usage"
  | "api-keys"
  | "developer"
  | "mcp"
  | "appearance"
  | "chat";

export const SETTINGS_SECTIONS: Array<{ id: SettingsSectionId; label: string; icon: typeof UserRound }> = [
  { id: "account", label: "Account", icon: UserRound },
  { id: "usage", label: "Usage", icon: Gauge },
  { id: "api-keys", label: "Taraspace API", icon: KeyRound },
  { id: "developer", label: "Developer", icon: KeyRound },
  { id: "mcp", label: "Tara MCP", icon: Plug },
  { id: "appearance", label: "Appearance", icon: SlidersHorizontal },
  { id: "chat", label: "Chat thread", icon: MessagesSquare },
];

/** Account settings, carried over from v1: a dialog everywhere, fullscreen on phones. */
export function SettingsDialog({
  defaultSection = "account",
  open,
  onOpenChange,
}: {
  defaultSection?: SettingsSectionId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [section, setSection] = useState<SettingsSectionId>(defaultSection);
  const viewer = useViewer();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid h-dvh w-full max-w-none grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none p-0 max-sm:left-0 max-sm:top-0 max-sm:translate-x-0 max-sm:translate-y-0 sm:h-[min(85dvh,42rem)] sm:w-[calc(100%-2rem)] sm:max-w-4xl sm:rounded-xl">
        <header className="border-b border-border px-5 py-4 pr-12 sm:px-6">
          <DialogTitle className="text-lg">Settings</DialogTitle>
        </header>
        <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] sm:grid-cols-[13rem_minmax(0,1fr)] sm:grid-rows-1">
          <nav aria-label="Settings sections" className="grid grid-cols-2 gap-1 bg-muted/20 p-3 sm:flex sm:flex-col sm:p-4">
            {SETTINGS_SECTIONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={section === id ? "page" : undefined}
                onClick={() => setSection(id)}
                className={`flex h-11 shrink-0 items-center gap-2.5 rounded-lg px-3 text-left text-[15px] motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${section === id ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:bg-background/70 hover:text-foreground"}`}
              >
                <Icon className="size-4" aria-hidden="true" />{label}
              </button>
            ))}
          </nav>
          <ScrollArea className="min-h-0">
            {/* Keyed so that each section opens at its top. */}
            <div key={section} className="min-w-0 p-5 sm:p-8">
              {viewer.status === "user" ? (
                <>
                  {section === "account" ? <AccountSection /> : null}
                  {section === "usage" ? <UsageSection /> : null}
                  {section === "api-keys" ? <ApiKeysSection kind="taraspace" /> : null}
                  {section === "developer" ? <div className="space-y-8">
                    <ApiKeysSection kind="taraspace" />
                    <ApiKeysSection kind="gateway" />
                  </div> : null}
                  {section === "mcp" ? <McpSection /> : null}
                  {section === "appearance" ? <AppearanceSection /> : null}
                  {section === "chat" ? <ChatStyleSection /> : null}
                </>
              ) : null}
              {viewer.status === "guest" ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">Sign in to see your settings.</p>
                  <Button variant="accent" nativeButton={false} render={<Link href="/login" />}>Sign in</Button>
                </div>
              ) : null}
              {viewer.status === "error" ? <p role="alert" className="text-sm text-destructive">{viewer.message}</p> : null}
            </div>
          </ScrollArea>
        </div>
      </DialogContent>
    </Dialog>
  );
}
