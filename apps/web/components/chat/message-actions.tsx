"use client";

import { Check, Copy, Square, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { speakText, speechSupported, stopSpeech } from "@/lib/speech";

/** Copy + read aloud for one assistant reply. Shown under the message. */
export function MessageActions({ text, copy: withCopy = true, speak = true }: { text: string; copy?: boolean; speak?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const canSpeak = speak && speechSupported();
  useEffect(() => () => stopSpeech(), []);
  if (!text.trim()) return null;

  const copy = async () => {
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
  const toggleSpeech = () => {
    if (speaking) {
      stopSpeech();
      setSpeaking(false);
      return;
    }
    if (speakText(text, () => setSpeaking(false))) setSpeaking(true);
  };

  return <div className="flex items-center gap-1">
    {withCopy ? <Button type="button" variant="ghost" size="icon-sm" className="h-7 min-w-7 rounded-md text-muted-foreground hover:text-foreground" aria-label="Copy message" title="Copy message" onClick={copy}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button> : null}
    {canSpeak ? <Button type="button" variant="ghost" size="icon-sm" className="h-7 min-w-7 rounded-md text-muted-foreground hover:text-foreground" aria-label={speaking ? "Stop reading aloud" : "Read aloud"} title={speaking ? "Stop reading aloud" : "Read aloud"} onClick={toggleSpeech}>
      {speaking ? <Square aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
    </Button> : null}
  </div>;
}
