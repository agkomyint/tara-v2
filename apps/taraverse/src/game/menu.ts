import type { GfxSettings, Graphics, PresetName } from "./graphics";
import { PRESETS } from "./graphics";
import type { Input } from "./input";
import type { Sky } from "./sky";
import { GAME_NAME } from "../config";

const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) => Object.assign(el.style, s);
const btn: Partial<CSSStyleDeclaration> = { padding: "8px 14px", background: "#1a2236", color: "#f1f4f8", border: "1px solid #2c3858", borderRadius: "6px", cursor: "pointer", font: "inherit" };
const FULL: Partial<CSSStyleDeclaration> = { display: "block", width: "100%", margin: "6px 0", textAlign: "left" };

type Tab = "main" | "graphics" | "world" | "controls";

/** Pause / game menu (Esc) with Graphics, Time-of-day and Controls sections. */
export class GameMenu {
  private root = document.createElement("div");
  private body = document.createElement("div");
  private isOpen = false;
  private tab: Tab = "main";

  constructor(private gfx: Graphics, private sky: Sky, private input: Input, private checkpoints: () => void, private busy: () => boolean, private assists?: { names: string[]; get(): string; set(name: string): void }) {
    css(this.root, { position: "fixed", inset: "0", background: "rgba(4,7,14,.72)", display: "none", alignItems: "center", justifyContent: "center", zIndex: "30", font: "15px system-ui, sans-serif", color: "#f1f4f8" });
    const panel = document.createElement("div");
    css(panel, { background: "rgba(10,15,28,.97)", border: "1px solid rgba(255,227,160,.4)", borderRadius: "12px", padding: "22px 26px", width: "min(460px, 92vw)", maxHeight: "86vh", overflowY: "auto", boxSizing: "border-box" });
    panel.append(this.body);
    this.root.append(panel);
    document.body.append(this.root);

    const open = document.createElement("button");
    open.textContent = "Menu (Esc)";
    css(open, { ...btn, position: "fixed", right: "14px", bottom: "12px", zIndex: "6", opacity: ".75", padding: "5px 10px", fontSize: "12px" });
    open.addEventListener("click", () => this.toggle());
    document.body.append(open);

    window.addEventListener("keydown", (e) => {
      if (e.code === "Escape") {
        e.preventDefault();
        this.toggle();
      }
    });
    this.render();
  }

  toggle(force?: boolean): void {
    const on = force ?? !this.isOpen;
    if (on && this.busy()) return; // not during dialogue
    this.isOpen = on;
    this.root.style.display = on ? "flex" : "none";
    this.input.locked = on;
    if (on) {
      this.tab = "main";
      this.render();
    }
  }

  private go(tab: Tab): void {
    this.tab = tab;
    this.render();
  }

  private button(label: string, fn: () => void, extra: Partial<CSSStyleDeclaration> = {}): HTMLButtonElement {
    const b = document.createElement("button");
    b.textContent = label;
    css(b, { ...btn, ...extra });
    b.addEventListener("click", fn);
    return b;
  }

  private heading(t: string): void {
    const d = document.createElement("div");
    d.textContent = t;
    css(d, { color: "#ffe3a0", fontWeight: "700", letterSpacing: ".18em", fontSize: "13px", marginBottom: "14px" });
    this.body.append(d);
  }

  private backButton(): void {
    this.body.append(this.button("Back", () => this.go("main"), { ...FULL, marginTop: "18px" }));
  }

  private render(): void {
    this.body.replaceChildren();
    if (this.tab === "main") this.renderMain();
    else if (this.tab === "graphics") this.renderGraphics();
    else if (this.tab === "world") this.renderWorld();
    else this.renderControls();
  }

  private renderMain(): void {
    this.heading(GAME_NAME.toUpperCase());
    this.body.append(
      this.button("Resume", () => this.toggle(false), FULL),
      this.button("Graphics", () => this.go("graphics"), FULL),
      this.button("Time of day", () => this.go("world"), FULL),
      this.button("Story missions", () => {
        this.toggle(false);
        this.checkpoints();
      }, FULL),
      this.button("Controls", () => this.go("controls"), FULL),
    );
  }

  private renderGraphics(): void {
    this.heading("GRAPHICS");
    const s = this.gfx.settings;
    const row = document.createElement("div");
    css(row, { display: "flex", gap: "6px", marginBottom: "14px" });
    for (const name of Object.keys(PRESETS) as PresetName[]) {
      const p = PRESETS[name];
      const active = (Object.keys(p) as (keyof GfxSettings)[]).every((k) => p[k] === s[k]);
      row.append(this.button(name[0]!.toUpperCase() + name.slice(1), () => {
        this.gfx.apply(p);
        this.render();
      }, { flex: "1", background: active ? "#3a4a7a" : "#1a2236", textAlign: "center", padding: "8px 4px" }));
    }
    this.body.append(row);

    const toggle = (label: string, key: "shadows" | "bloom" | "toneMapping" | "fxaa") => {
      const l = document.createElement("label");
      css(l, { display: "flex", justifyContent: "space-between", margin: "10px 0", cursor: "pointer" });
      const c = document.createElement("input");
      c.type = "checkbox";
      c.checked = s[key];
      c.addEventListener("change", () => {
        this.gfx.apply({ [key]: c.checked });
        this.render();
      });
      l.append(label, c);
      this.body.append(l);
    };
    toggle("Shadows", "shadows");

    const sel = document.createElement("select");
    const names: Record<number, string> = { 1024: "Low (1024)", 2048: "Medium (2048)", 4096: "High (4096)" };
    for (const n of [1024, 2048, 4096]) sel.add(new Option(names[n], String(n), false, n === s.shadowRes));
    sel.addEventListener("change", () => {
      this.gfx.apply({ shadowRes: Number(sel.value) as GfxSettings["shadowRes"] });
      this.render();
    });
    const sl = document.createElement("label");
    css(sl, { display: "flex", justifyContent: "space-between", margin: "10px 0" });
    sl.append("Shadow quality", sel);
    this.body.append(sl);

    toggle("Bloom (glow)", "bloom");
    toggle("Cinematic tone mapping", "toneMapping");
    toggle("Anti-aliasing (FXAA)", "fxaa");

    const slider = (label: string, key: "resolution" | "viewDistance", fmt: (v: number) => string) => {
      const wrap = document.createElement("div");
      css(wrap, { margin: "14px 0" });
      const t = document.createElement("div");
      css(t, { display: "flex", justifyContent: "space-between" });
      const val = document.createElement("span");
      val.textContent = fmt(s[key]);
      t.append(label, val);
      const r = document.createElement("input");
      r.type = "range";
      r.min = "0.5";
      r.max = "1.5";
      r.step = "0.05";
      r.value = String(s[key]);
      css(r, { width: "100%" });
      r.addEventListener("input", () => {
        val.textContent = fmt(Number(r.value));
      });
      r.addEventListener("change", () => this.gfx.apply({ [key]: Number(r.value) }));
      wrap.append(t, r);
      this.body.append(wrap);
    };
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    slider("Resolution scale", "resolution", pct);
    slider("View distance", "viewDistance", pct);

    const note = document.createElement("div");
    note.textContent = "Browsers have no hardware ray tracing; shadows + bloom + tone mapping are the closest equivalent.";
    css(note, { fontSize: "12px", opacity: ".55", marginTop: "10px" });
    this.body.append(note);
    this.backButton();
  }

  private renderWorld(): void {
    this.heading("TIME OF DAY");
    const fmt = (x: number) => `${String(Math.floor(x)).padStart(2, "0")}:${String(Math.floor((x % 1) * 60)).padStart(2, "0")}`;
    const t = document.createElement("div");
    t.textContent = `Clock  ${fmt(this.sky.hours)}`;
    const r = document.createElement("input");
    r.type = "range";
    r.min = "0";
    r.max = "24";
    r.step = "0.05";
    r.value = String(this.sky.hours);
    css(r, { width: "100%", margin: "8px 0 14px" });
    r.addEventListener("input", () => {
      this.sky.setTime(Number(r.value));
      t.textContent = `Clock  ${fmt(this.sky.hours)}`;
    });
    this.body.append(t, r);

    const row = document.createElement("div");
    css(row, { display: "flex", gap: "6px", marginBottom: "14px" });
    for (const [label, hr] of [["Dawn", 6], ["Noon", 12], ["Sunset", 18], ["Midnight", 0]] as const) {
      row.append(this.button(label, () => {
        this.sky.setTime(hr);
        this.render();
      }, { flex: "1", textAlign: "center", padding: "8px 2px" }));
    }
    this.body.append(row);

    const sp = document.createElement("div");
    css(sp, { display: "flex", gap: "6px" });
    for (const [label, v] of [["Paused", 0], ["Normal", 1], ["Fast", 30]] as const) {
      sp.append(this.button(label, () => {
        this.sky.speed = v;
        this.render();
      }, { flex: "1", textAlign: "center", background: this.sky.speed === v ? "#3a4a7a" : "#1a2236" }));
    }
    this.body.append(sp);
    this.backButton();
  }

  private renderControls(): void {
    this.heading("CONTROLS");
    const lines = [
      "WASD - move",
      "Shift - run",
      "Space - jump / swim up / handbrake",
      "Car: W gas, S brake (hold at a stop to reverse), A/D steer",
      "Car: V camera view, C look back",
      "Gamepad: stick steer, RT gas, LT brake, A/RB handbrake",
      "Ctrl - dive",
      "E - interact / enter or leave car",
      "Mouse drag, scroll - camera",
      "M - big map    N - music",
      "T - jump time of day    Y - fast time",
      "F2 - story missions    Esc - this menu",
    ];
    for (const l of lines) {
      const d = document.createElement("div");
      d.textContent = l;
      css(d, { margin: "7px 0", opacity: ".9" });
      this.body.append(d);
    }
    if (this.assists) {
      const a = this.assists;
      this.heading("DRIVING ASSISTS");
      const row = document.createElement("div");
      css(row, { display: "flex", gap: "6px" });
      for (const name of a.names) {
        row.append(this.button(name, () => {
          a.set(name);
          this.render();
        }, { flex: "1", textAlign: "center", background: a.get() === name ? "#3a4a7a" : "#1a2236" }));
      }
      this.body.append(row);
      const note = document.createElement("div");
      note.textContent = "Arcade: traction and stability control, air control, quick recovery. Realistic: ABS only, light traction control.";
      css(note, { margin: "8px 0", opacity: ".65", fontSize: "13px" });
      this.body.append(note);
    }
    this.backButton();
  }
}
