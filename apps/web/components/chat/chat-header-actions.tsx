"use client";

import Link from "next/link";
import { Check, Copy, Download, SquarePen } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { downloadText, exportFilename, toMarkdown, type ExportMessage } from "@/lib/chat/conversation-io";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Per-chat tools: copy the conversation, export it as Markdown, or start over. */
export function ChatHeaderActions({
  title,
  messages,
}: {
  title: string;
  messages: readonly ExportMessage[];
}) {
  const [copied, setCopied] = useState(false);
  const startNewChat = useWorkspaceStore((state) => state.startNewChat);
  if (!messages.length) return null;
  const markdown = () => toMarkdown(title, messages);

  const copyAll = async () => {
    const text = markdown();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const exportAll = () => downloadText(exportFilename(title), markdown());

  return <>
    <Button type="button" variant="ghost" size="icon-sm" className="h-8 min-w-8 rounded-lg text-muted-foreground hover:text-foreground" aria-label="Copy conversation" title="Copy conversation" onClick={copyAll}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
    <Button type="button" variant="ghost" size="icon-sm" className="h-8 min-w-8 rounded-lg text-muted-foreground hover:text-foreground" aria-label="Export conversation" title="Export conversation (.md)" onClick={exportAll}>
      <Download aria-hidden="true" />
    </Button>
    <Button type="button" variant="ghost" size="icon-sm" className="h-8 min-w-8 rounded-lg text-muted-foreground hover:text-foreground" aria-label="New session" title="New session (Ctrl/Cmd+Shift+O)" nativeButton={false} render={<Link href="/chat" onClick={() => startNewChat()} />}>
      <SquarePen aria-hidden="true" />
    </Button>
  </>;
}
