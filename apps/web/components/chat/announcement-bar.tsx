"use client";

import { Megaphone, Wrench, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { type Announcement, closeAnnouncement, closedAnnouncements, currentAnnouncements } from "@/lib/announcements/client";

/** The newest announcement from HQ that this browser has not closed, above the chat. */
export function AnnouncementBar() {
  const [shown, setShown] = useState<Announcement>();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let current = true;
    void currentAnnouncements().then((list) => {
      if (!current) return;
      const closed = closedAnnouncements();
      setShown(list.find((item) => !closed.includes(item.id)));
    });
    return () => {
      current = false;
    };
  }, []);

  if (!shown) return null;
  const Icon = shown.kind === "maintenance" ? Wrench : Megaphone;
  return (
    <div role="status" className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 py-2 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
      <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="font-medium">{shown.title}</span>
        <span className={open ? "mt-1 block whitespace-pre-wrap text-muted-foreground" : "ml-2 truncate text-muted-foreground"}>{shown.body}</span>
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close announcement"
        className="-my-1 size-10 shrink-0"
        onClick={() => {
          closeAnnouncement(shown.id);
          setShown(undefined);
        }}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}
