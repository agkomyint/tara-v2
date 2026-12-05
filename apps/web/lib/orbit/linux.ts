/**
 * Unkernel Linux: a real kernel running in this browser (https://github.com/pithings/unkernel), shown as a bare shell.
 * No network and no disk: nothing leaves the browser and files last until the page goes.
 * One machine for the page, so it lives on while Orbit is shut or another session is shown.
 */
type Machine = { element: HTMLDivElement; fit: () => void; stop: () => void };

let machine: Machine | null = null;
let starting: Promise<Machine> | null = null;
/** Goes up on every stop, so a boot that is no longer wanted is thrown away. */
let generation = 0;

/** A theme token as a colour the terminal can read. */
function token(name: string) {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!canvas) return undefined;
  canvas.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name);
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

const colours = () => ({ background: token("--background"), foreground: token("--foreground"), cursor: token("--foreground"), selectionBackground: token("--muted") });

async function create(): Promise<Machine> {
  const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
  const element = document.createElement("div");
  element.className = "h-full w-full";
  const mono = getComputedStyle(document.body).getPropertyValue("--font-geist-mono").trim();
  const term = new Terminal({ fontFamily: mono || "monospace", fontSize: 13, cursorBlink: true, minimumContrastRatio: 4.5, theme: colours() });
  const fitter = new FitAddon();
  term.loadAddon(fitter);
  const themed = new MutationObserver(() => { term.options.theme = colours(); });
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-palette"] });

  let stopped = false;
  let type: ((text: string) => void) | null = null;
  let halt: (() => void) | null = null;
  let resize: ((cols: number, rows: number) => void) | null = null;
  term.onData((text) => type?.(text));
  term.onResize(({ cols, rows }) => resize?.(cols, rows));

  const boot = async () => {
    term.reset();
    term.writeln("Starting Linux (GPL-2.0, source: https://github.com/pithings/unkernel)");
    try {
      const { checkSupport, createKernel } = await import("unkernel/web");
      const support = await checkSupport();
      if (!support.ok) {
        term.writeln(`This browser cannot run it: ${support.problems.join("; ")}.`);
        term.writeln("Use Chrome or Edge 137+, Firefox 153+ or Safari 27+.");
        return;
      }
      // In a worker, so a busy program does not freeze the page.
      const kernel = await createKernel({ worker: true, memoryMiB: 256 });
      halt = () => void kernel.stop();
      if (stopped) return halt();
      const shell = await kernel.spawn(undefined, undefined, { cols: term.cols, rows: term.rows });
      type = (text) => void shell.write(text);
      resize = (cols, rows) => void shell.resize(cols, rows);
      term.reset();
      await shell.output.pipeTo(new WritableStream({ write: (bytes) => term.write(bytes) }));
    } catch (failure) {
      if (!stopped) term.writeln(`\r\n${failure instanceof Error ? failure.message : "Linux could not start."}`);
    }
    if (stopped) return;
    // The shell ended or never began: Enter starts a fresh machine.
    halt?.();
    halt = resize = null;
    term.writeln("\r\nLinux stopped. Press Enter to start again.");
    type = (text) => { if (text === "\r") { type = null; void boot(); } };
  };

  let opened = false;
  return {
    element,
    // Called once the element is on the page and each time its size changes.
    fit: () => {
      if (!element.clientWidth || !element.clientHeight) return;
      if (!opened) term.open(element);
      fitter.fit();
      if (!opened) {
        opened = true;
        term.focus();
        void boot();
      }
    },
    stop: () => {
      stopped = true;
      halt?.();
      themed.disconnect();
      term.dispose();
      element.remove();
    },
  };
}

/** Puts the shell into `container`, starting Linux the first time. Returns how to take it out again. */
export function showLinux(container: HTMLElement) {
  let gone = false;
  let watch: ResizeObserver | null = null;
  const mine = generation;
  void (machine ? Promise.resolve(machine) : (starting ??= create())).then((made) => {
    if (mine !== generation) return made.stop();
    machine = made;
    starting = null;
    if (gone) return;
    container.append(made.element);
    watch = new ResizeObserver(() => made.fit());
    watch.observe(container);
  });
  return () => {
    gone = true;
    watch?.disconnect();
    machine?.element.remove();
  };
}

export function stopLinux() {
  generation += 1;
  machine?.stop();
  machine = starting = null;
}
