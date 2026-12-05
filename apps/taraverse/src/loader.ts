/**
 * The loading screen in index.html. Progress is real: main.ts reports each startup step,
 * and yields a frame between steps so the bar and log actually repaint.
 */
const el = document.getElementById("start") as HTMLDivElement;
const label = document.getElementById("ld-label") as HTMLSpanElement;
const pct = document.getElementById("ld-pct") as HTMLSpanElement;
const bar = document.getElementById("ld-bar") as HTMLDivElement;
const fill = document.getElementById("ld-fill") as HTMLDivElement;
const log = document.getElementById("ld-log") as HTMLUListElement;

let shown = 0;
let ready = false;

/** Sets the bar (0..1, never moves backwards) and the current step's label. */
export function progress(fraction: number, text?: string): void {
  shown = Math.max(shown, Math.min(1, fraction));
  const p = Math.round(shown * 100);
  fill.style.width = `${p}%`;
  pct.textContent = `${String(p).padStart(3, "0")}%`;
  bar.setAttribute("aria-valuenow", String(p));
  if (text !== undefined) label.textContent = text;
}

/** Starts a new step: updates the label and adds a line to the log. */
export function step(fraction: number, text: string): Promise<void> {
  progress(fraction, text);
  const li = document.createElement("li");
  li.textContent = text.toLowerCase();
  log.append(li);
  while (log.children.length > 3) log.firstElementChild!.remove();
  return frame();
}

/** Waits for the next animation frame so the page can repaint. */
export function frame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => r()));
}

/** Everything is loaded: show the prompt and call `onEnter` on the first click or key. */
export function finish(onEnter: () => void): void {
  progress(1, "Ready");
  ready = true;
  el.classList.add("ready");
  const go = () => {
    window.removeEventListener("keydown", go);
    el.removeEventListener("pointerdown", go);
    el.classList.add("gone");
    setTimeout(() => el.remove(), 600);
    onEnter();
  };
  window.addEventListener("keydown", go);
  el.addEventListener("pointerdown", go);
}

export const isReady = () => ready;
