"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type { StreamdownProps } from "streamdown";

import { cn } from "@/lib/utils";

// Markdown rendering (shiki, mermaid, katex) is heavy, so load it as its own chunk.
const Streamdown = dynamic(() => import("streamdown").then((module) => module.Streamdown), {
  loading: () => <div className="h-5 animate-pulse rounded bg-muted" aria-hidden="true" />,
});

export type MessageProps = ComponentProps<"div"> & {
  from: "user" | "assistant";
};

export function Message({ from, className, ...props }: MessageProps) {
  return (
    <div
      className={cn(
        "flex w-full",
        from === "user" ? "justify-end" : "justify-start",
        className,
      )}
      {...props}
    />
  );
}

export type MessageContentProps = ComponentProps<"div"> & {
  from: "user" | "assistant";
};

export function MessageContent({
  from,
  className,
  ...props
}: MessageContentProps) {
  return (
    <div
      className={cn(
        "max-w-[88%] rounded-lg px-3 py-2 text-sm leading-relaxed",
        from === "user"
          ? "bg-accent text-accent-foreground"
          : "bg-background text-foreground ring-1 ring-border/50",
        className,
      )}
      {...props}
    />
  );
}

export type MessageResponseProps = StreamdownProps & {
  isStreaming?: boolean;
};

export function MessageResponse({
  className,
  isStreaming,
  ...props
}: MessageResponseProps) {
  return (
    <Streamdown
      className={cn(
        "prose prose-sm max-w-none text-sm leading-relaxed dark:prose-invert prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-0.5 prose-pre:my-2",
        className,
      )}
      isAnimating={isStreaming}
      {...props}
    />
  );
}
