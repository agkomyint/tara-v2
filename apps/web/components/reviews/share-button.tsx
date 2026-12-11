"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

/** Shares the page's own address: the device's share sheet where there is one, else it copies the link. */
export function ShareButton({ title }: { title: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        // Closed without sharing: nothing to do.
        return;
      }
    }
    await navigator.clipboard.writeText(url).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <Button variant="outline" className="min-h-10" onClick={share}>
      {copied ? "Link copied" : "Share"}
    </Button>
  );
}
