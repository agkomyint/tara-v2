"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";

import { Button } from "@/components/ui/button";

/** Page-level behaviour for the landing page: smooth in-page scrolling, the current section in the nav, and scroll reveals. Renders nothing. */
export function LandingInteractions({ rootId }: { rootId: string }) {
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      const hash = link?.getAttribute("href");
      const target = hash && hash.length > 1 ? document.getElementById(hash.slice(1)) : null;
      if (!hash || !target) return;
      event.preventDefault();
      target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" });
      window.history.replaceState(null, "", hash);
    }
    root.addEventListener("click", onClick);

    const reveal = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        (entry.target as HTMLElement).dataset.reveal = "shown";
        reveal.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -8% 0px" });
    for (const element of root.querySelectorAll<HTMLElement>("[data-reveal]")) {
      if (element.getBoundingClientRect().top < window.innerHeight) continue;
      element.dataset.reveal = "pending";
      reveal.observe(element);
    }

    const navLinks = [...root.querySelectorAll<HTMLAnchorElement>("[data-nav]")];
    const spy = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const link = navLinks.find((candidate) => candidate.dataset.nav === entry.target.id);
        if (!link) continue;
        if (entry.isIntersecting) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      }
    }, { rootMargin: "-40% 0px -55% 0px" });
    for (const link of navLinks) {
      const section = document.getElementById(link.dataset.nav ?? "");
      if (section) spy.observe(section);
    }

    return () => {
      root.removeEventListener("click", onClick);
      reveal.disconnect();
      spy.disconnect();
    };
  }, [rootId]);

  return null;
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <Button type="button" size="xs" variant="outline" onClick={copy} aria-label={label} className="shrink-0">
      {copied ? <Check aria-hidden="true" className="text-accent" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </Button>
  );
}
