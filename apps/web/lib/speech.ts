"use client";

export const speechSupported = () => typeof window !== "undefined" && "speechSynthesis" in window;

export function stopSpeech() {
  if (speechSupported()) window.speechSynthesis.cancel();
}

/** Speaks one text, cancelling whatever is playing. Returns false when unsupported. */
export function speakText(text: string, onDone?: () => void) {
  if (!speechSupported()) return false;
  const clean = text.trim();
  if (!clean) return false;
  window.speechSynthesis.cancel();
  const voice = new SpeechSynthesisUtterance(clean);
  voice.rate = 1;
  if (onDone) {
    voice.onend = onDone;
    voice.onerror = onDone;
  }
  window.speechSynthesis.speak(voice);
  return true;
}
