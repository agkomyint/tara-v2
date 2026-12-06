import type { ModelBrains } from "./brains";
import { DAY, YEAR_DAYS, type BrainKind, type Person, type Sim, type Town } from "./world";

/**
 * The life screens: your body's needs (top right), who is near, a person's card (click a body or press F),
 * the market, the world dashboard (J), and the moment of death and rebirth.
 */
const CSS = `
.tv-panel { position: fixed; z-index: 5; color: #e8ecf2; font: 13px/1.45 system-ui, sans-serif; background: rgb(12 15 22 / .82);
  border: 1px solid rgb(255 255 255 / .1); border-radius: 12px; backdrop-filter: blur(8px); box-shadow: 0 8px 30px rgb(0 0 0 / .35); }
.tv-panel h3 { margin: 0 0 6px; font-size: 15px; } .tv-panel h4 { margin: 12px 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: #8ea0b8; }
.tv-muted { color: #8ea0b8; } .tv-bad { color: #ff7b72; } .tv-good { color: #7ee787; }
.tv-bar { height: 6px; border-radius: 3px; background: rgb(255 255 255 / .12); overflow: hidden; margin: 2px 0 6px; }
.tv-bar > i { display: block; height: 100%; }
.tv-btn { font: inherit; color: #e8ecf2; background: rgb(255 255 255 / .1); border: 1px solid rgb(255 255 255 / .14); border-radius: 8px;
  padding: 6px 10px; margin: 3px 4px 0 0; cursor: pointer; min-height: 32px; }
.tv-btn:hover { background: rgb(255 255 255 / .18); } .tv-btn:disabled { opacity: .4; cursor: default; }
.tv-btn.on { background: #2f81f7; border-color: #2f81f7; } .tv-btn.warn { border-color: #ff7b72; color: #ffb3ad; }
.tv-btn.play { background: #238636; border-color: #2ea043; }
.tv-input { font: inherit; color: #e8ecf2; background: rgb(0 0 0 / .35); border: 1px solid rgb(255 255 255 / .16); border-radius: 8px; padding: 6px 8px; width: 100%; box-sizing: border-box; margin: 2px 0 8px; }
.tv-table { width: 100%; border-collapse: collapse; font-size: 12px; } .tv-table td, .tv-table th { padding: 4px 6px; text-align: left; border-bottom: 1px solid rgb(255 255 255 / .06); }
.tv-table th { color: #8ea0b8; font-weight: 500; } .tv-link { color: #79c0ff; cursor: pointer; }
.tv-tabs { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 10px; }
.tv-stat { display: inline-block; min-width: 92px; margin: 0 14px 8px 0; } .tv-stat b { display: block; font-size: 20px; }
.tv-feed div { padding: 3px 0; border-bottom: 1px solid rgb(255 255 255 / .05); }
`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const bar = (v: number, color: string) => `<div class="tv-bar"><i style="width:${Math.max(0, Math.min(100, v))}%;background:${color}"></i></div>`;
const spark = (vals: number[], color: string, w = 260, h = 44) => {
  if (vals.length < 2) return `<span class="tv-muted">(after the first day)</span>`;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)}`).join(" ");
  return `<svg width="${w}" height="${h}" style="display:block"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6"/></svg><span class="tv-muted">${lo.toFixed(0)} – ${hi.toFixed(0)}</span>`;
};

export interface LifeHooks {
  travelTo(mx: number, mz: number): void;
  /** The soul moved into another body: put the camera on it. */
  possessed(p: Person): void;
}

type Tab = "world" | "people" | "economy" | "power" | "history" | "brains";

export class LifeUI {
  private life: HTMLDivElement;
  private near: HTMLDivElement;
  private card: HTMLDivElement;
  private dash: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private cardFor: { kind: "person"; id: number } | { kind: "market"; town: string } | null = null;
  private tab: Tab = "world";
  private search = "";
  private toastUntil = 0;

  constructor(private sim: Sim, private brains: ModelBrains, private hooks: LifeHooks) {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.append(style);
    const panel = (css: Partial<CSSStyleDeclaration>) => {
      const el = document.createElement("div");
      el.className = "tv-panel";
      Object.assign(el.style, css);
      // Typing in a box must not move the player or fire game keys.
      el.addEventListener("keydown", (e) => e.target instanceof HTMLInputElement && e.stopPropagation());
      el.addEventListener("keyup", (e) => e.target instanceof HTMLInputElement && e.stopPropagation());
      document.body.append(el);
      return el;
    };
    this.life = panel({ top: "12px", right: "14px", width: "240px", padding: "12px 14px" });
    this.near = panel({ bottom: "80px", left: "50%", transform: "translateX(-50%)", padding: "8px 14px", display: "none", textAlign: "center", pointerEvents: "none" });
    this.card = panel({ top: "50%", right: "14px", transform: "translateY(-50%)", width: "320px", maxHeight: "80vh", overflowY: "auto", padding: "14px", display: "none" });
    this.dash = panel({ top: "12px", left: "14px", bottom: "12px", width: "min(720px, calc(100vw - 300px))", overflowY: "auto", padding: "16px", display: "none" });
    this.toastEl = panel({ top: "16px", left: "50%", transform: "translateX(-50%)", padding: "8px 14px", display: "none", pointerEvents: "none" });
    this.card.addEventListener("click", (e) => this.onClick(e));
    this.dash.addEventListener("click", (e) => this.onClick(e));
    this.dash.addEventListener("change", (e) => this.onChange(e));
    this.dash.addEventListener("input", (e) => this.onInput(e));
  }

  get open(): boolean {
    return this.card.style.display !== "none" || this.dash.style.display !== "none";
  }

  toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.style.display = "block";
    this.toastUntil = performance.now() + 2600;
  }

  /** Called a few times a second. `nearby` is the person (or market) in reach of the player. */
  update(nearby: Person | undefined, market: Town | undefined): void {
    const me = this.sim.me;
    if (performance.now() > this.toastUntil) this.toastEl.style.display = "none";
    if (me) {
      const t = this.sim.town(me);
      const speed = this.sim.speed;
      this.life.innerHTML =
        `<h3>${esc(this.sim.name(me))}</h3>` +
        `<div class="tv-muted">${Math.floor(this.sim.age(me))} · ${me.job === "none" ? "no job" : me.job} · ${esc(t.name)}</div>` +
        `<div class="tv-muted">${this.sim.clock()}${speed !== 1 ? ` · ×${speed}` : ""}${me.doing === "sleep" ? " · <b>asleep</b>" : ""}</div>` +
        `<div style="margin-top:8px">Food ${Math.round(me.hunger)}</div>${bar(me.hunger, me.hunger < 25 ? "#ff7b72" : "#e3b341")}` +
        `<div>Rest ${Math.round(me.energy)}</div>${bar(me.energy, "#79c0ff")}` +
        `<div>Health ${Math.round(me.health)}</div>${bar(me.health, "#7ee787")}` +
        `<div>${Math.floor(me.money)} coins · ${Math.floor(me.food)} meals</div>` +
        `<div class="tv-muted">Life ${this.sim.lives} of this soul · karma ${this.sim.karma}</div>` +
        `<div class="tv-muted" style="margin-top:6px;font-size:11px">Click a person or F · R eat · Z sleep · J world</div>`;
    }
    if (!this.open && (nearby || market)) {
      this.near.style.display = "block";
      if (nearby) {
        const said = nearby.say && (nearby.sayUntil ?? 0) > this.sim.minute ? `<div>“${esc(nearby.say)}”</div>` : "";
        const rel = me ? this.sim.relation(me, nearby) : undefined;
        this.near.innerHTML = `${said}<b>${esc(this.sim.name(nearby))}</b> <span class="tv-muted">${Math.floor(this.sim.age(nearby))} · ${rel ? `your ${rel}` : nearby.job === "none" ? nearby.doing : nearby.job}${nearby.brain === "model" ? " · AI" : ""}</span> · F`;
      } else this.near.innerHTML = `<b>${esc(market!.name)} market</b> <span class="tv-muted">a meal ${Math.ceil(market!.price)} coins</span> · F`;
    } else this.near.style.display = "none";
    if (this.cardFor) this.renderCard();
  }

  /** Re-renders the dashboard (once a second while open), unless a box in it is being typed in. */
  tickDash(): void {
    if (this.dash.style.display === "none") return;
    const a = document.activeElement;
    if (a && this.dash.contains(a) && (a instanceof HTMLInputElement || a instanceof HTMLSelectElement)) return;
    this.renderDash();
  }

  showPerson(p: Person): void {
    this.cardFor = { kind: "person", id: p.id };
    this.card.style.display = "block";
    this.renderCard();
  }

  showMarket(t: Town): void {
    this.cardFor = { kind: "market", town: t.id };
    this.card.style.display = "block";
    this.renderCard();
  }

  closeCard(): void {
    this.cardFor = null;
    this.card.style.display = "none";
  }

  toggleDash(): void {
    const show = this.dash.style.display === "none";
    this.dash.style.display = show ? "block" : "none";
    if (show) this.renderDash();
  }

  /** The soul's body died: show who it was and who it is now; `go` takes the player there. */
  death(dead: Person, next: Person, go: () => void): void {
    const el = document.createElement("div");
    el.className = "tv-panel";
    Object.assign(el.style, { inset: "0", borderRadius: "0", display: "grid", placeItems: "center", background: "rgb(0 0 0 / .86)", zIndex: "8" });
    const fam = this.sim.family(next).filter((f) => f.who.alive).slice(0, 4).map((f) => `${f.rel} ${esc(f.who.first)}`).join(", ");
    el.innerHTML = `<div style="max-width:440px;text-align:center">
      <div class="tv-muted">${this.sim.clock()}</div>
      <h3 style="font-size:22px;margin:10px 0">${esc(this.sim.name(dead))} died at ${Math.floor(this.sim.age(dead))}</h3>
      <div class="tv-bad">${esc(dead.cause ?? "")}</div>
      <p style="margin:22px 0 6px">Your soul wakes again as</p>
      <h3 style="font-size:20px">${esc(this.sim.name(next))}, ${Math.floor(this.sim.age(next))}</h3>
      <div class="tv-muted">${esc(this.sim.town(next).name)}${fam ? ` · ${fam}` : ""}</div>
      <button class="tv-btn play" style="margin-top:20px">Live this life</button></div>`;
    el.querySelector("button")!.addEventListener("click", () => {
      el.remove();
      go();
    });
    document.body.append(el);
  }

  // ---------- cards ----------

  private renderCard(): void {
    const c = this.cardFor;
    const me = this.sim.me;
    if (!c || !me) return;
    if (c.kind === "market") {
      const t = this.sim.towns.find((x) => x.id === c.town)!;
      const leader = this.sim.get(t.leader);
      this.card.innerHTML =
        `<h3>${esc(t.name)} market</h3>` +
        `<div>A meal: <b>${Math.ceil(t.price)}</b> coins · ${Math.floor(t.stock)} in stock</div>` +
        `<div class="tv-muted">Leader ${esc(this.sim.name(leader))} · tax ${Math.round(t.tax * 100)}% · treasury ${Math.floor(t.treasury)}</div>` +
        `<div style="margin-top:8px"><button class="tv-btn" data-act="buy">Buy a meal</button><button class="tv-btn" data-act="sell">Sell a meal</button></div>` +
        `<h4>Work here</h4><div class="tv-muted">Farmers and fishers make food at their workplace; workers and guards are paid by the town. Work 8:00–17:00.</div>` +
        ["farmer", "fisher", "worker", "guard"].map((j) => `<button class="tv-btn ${me.job === j ? "on" : ""}" data-job="${j}">${j}</button>`).join("") +
        `<div style="margin-top:10px"><button class="tv-btn" data-act="close">Close</button></div>`;
      return;
    }
    const p = this.sim.get(c.id);
    if (!p) return this.closeCard();
    const you = p.id === me.id;
    const rel = this.sim.relation(me, p);
    const fam = this.sim
      .family(p)
      .map(({ who, rel }) => `<div>${rel}: <span class="tv-link" data-person="${who.id}">${esc(this.sim.name(who))}</span> ${who.alive ? `<span class="tv-muted">${Math.floor(this.sim.age(who))}</span>` : `<span class="tv-muted">† ${Math.floor(this.sim.age(who))}</span>`}</div>`)
      .join("");
    const likes = p.likes[me.id] ?? 0;
    const said = p.say && (p.sayUntil ?? 0) > this.sim.minute ? `<div style="margin:6px 0">“${esc(p.say)}”</div>` : "";
    this.card.innerHTML =
      `<h3>${esc(this.sim.name(p))}${you ? " (you)" : ""}</h3>` +
      `<div class="tv-muted">${p.alive ? `${Math.floor(this.sim.age(p))} · ${p.job === "none" ? "no job" : p.job} · ${esc(this.sim.town(p).name)} · ${p.doing}` : `died at ${Math.floor(this.sim.age(p))}, ${esc(p.cause ?? "")}`}</div>` +
      (rel ? `<div>Your ${rel}</div>` : "") +
      said +
      (p.alive && !you
        ? `<div>Food ${Math.round(p.hunger)}</div>${bar(p.hunger, "#e3b341")}<div>Health ${Math.round(p.health)}</div>${bar(p.health, "#7ee787")}` +
          `<div class="tv-muted">Thinks of you: <span class="${likes < 0 ? "tv-bad" : likes > 0 ? "tv-good" : ""}">${likes > 30 ? "fondly" : likes > 5 ? "well" : likes < -30 ? "with hate" : likes < -5 ? "badly" : "nothing yet"}</span></div>` +
          `<div style="margin-top:8px"><button class="tv-btn play" data-act="play">Play as ${esc(p.first)}</button>` +
          `<button class="tv-btn" data-act="give">Give a meal</button><button class="tv-btn" data-act="buyfrom">Buy a meal</button>` +
          `<button class="tv-btn warn" data-act="attack" ${this.sim.age(p) < 14 ? "disabled" : ""}>Attack</button></div>` +
          `<h4>Brain</h4>` +
          (["rules", "model"] as BrainKind[]).map((b) => `<button class="tv-btn ${p.brain === b ? "on" : ""}" data-brain="${b}">${b === "rules" ? "Rules (free)" : "AI model"}</button>`).join("") +
          (p.brain === "model" && !this.brains.ready ? `<div class="tv-bad" style="font-size:12px">Set a model in the dashboard (J → Brains); until then the rules drive.</div>` : "")
        : "") +
      (fam ? `<h4>Family</h4>${fam}` : "") +
      (p.memory.length ? `<h4>Remembers</h4>${p.memory.slice(-5).reverse().map((m) => `<div class="tv-muted">${esc(m)}</div>`).join("")}` : "") +
      `<div style="margin-top:10px"><button class="tv-btn" data-act="close">Close</button></div>`;
  }

  private near3(p: Person): boolean {
    const me = this.sim.me;
    return !!me && Math.hypot(me.at.x - p.at.x, me.at.z - p.at.z) < 8;
  }

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act],[data-job],[data-brain],[data-person],[data-tab],[data-speed],[data-go]");
    if (!el) return;
    const me = this.sim.me;
    const d = el.dataset;
    if (d.tab) {
      this.tab = d.tab as Tab;
      return this.renderDash();
    }
    if (d.speed) {
      this.sim.speed = Number(d.speed);
      return this.renderDash();
    }
    if (d.person) {
      const p = this.sim.get(Number(d.person));
      if (p) this.showPerson(p);
      return;
    }
    if (d.go) {
      const p = this.sim.get(Number(d.go));
      if (p?.alive) this.hooks.travelTo(p.at.x, p.at.z);
      return;
    }
    if (!me) return;
    const c = this.cardFor;
    if (d.act === "close") return this.closeCard();
    if (d.act === "dash-wipe") return this.wipeConfirm(el);
    if (d.act === "dash-agents") return this.giveAgents(3);
    if (d.act === "dash-rules") {
      for (const p of this.sim.people) if (p.brain === "model") p.brain = "rules";
      return this.renderDash();
    }
    if (d.act === "dash-key") {
      const box = (id: string) => (this.dash.querySelector(`#${id}`) as HTMLInputElement).value.trim();
      this.brains.setConfig({ url: box("tv-url"), model: box("tv-model"), key: box("tv-key") || this.brains.config.key });
      this.toast(this.brains.ready ? "Model set. AI bodies start thinking." : "Fill in the address, model and key.");
      return this.renderDash();
    }
    if (c?.kind === "market") {
      const t = this.sim.towns.find((x) => x.id === c.town)!;
      if (d.act === "buy" || d.act === "sell") {
        if (me.town !== t.id) me.town = t.id; // you trade where you stand
        this.toast(this.sim.trade(me, d.act === "buy"));
      }
      if (d.job) {
        me.job = d.job as Person["job"];
        me.town = t.id;
        me.work = { ...t.market };
        this.toast(`You work as a ${d.job} in ${t.name} now, here at the market, 8:00 to 17:00.`);
      }
      return this.renderCard();
    }
    if (c?.kind === "person") {
      const p = this.sim.get(c.id);
      if (!p?.alive) return;
      if (d.brain) {
        p.brain = d.brain as BrainKind;
        this.sim.log("soul", `${this.sim.name(p)} now thinks with ${p.brain === "model" ? "an AI model" : "the rules"}.`);
        return this.renderCard();
      }
      if (d.act === "play") {
        this.sim.possess(p);
        this.closeCard();
        this.hooks.possessed(p);
        return;
      }
      if (!this.near3(p)) return this.toast(`Go closer to ${p.first}.`);
      if (d.act === "give") this.toast(this.sim.give(me, p));
      if (d.act === "buyfrom") this.toast(this.sim.buyFrom(me, p));
      if (d.act === "attack") this.toast(this.sim.attack(me, p));
      this.renderCard();
    }
  }

  private wipeConfirm(el: HTMLElement): void {
    if (el.dataset.sure) {
      localStorage.removeItem("taraverse.world.v1");
      location.reload();
      return;
    }
    el.dataset.sure = "1";
    el.textContent = "Press again: the whole world and every life in it is gone";
  }

  private giveAgents(n: number): void {
    const adults = this.sim.living().filter((p) => p.brain === "rules" && this.sim.age(p) >= 18);
    for (let i = 0; i < n && adults.length; i++) {
      const p = adults.splice(Math.floor(Math.random() * adults.length), 1)[0]!;
      p.brain = "model";
      this.sim.log("soul", `${this.sim.name(p)} now thinks with an AI model.`);
    }
    this.renderDash();
  }

  private onChange(e: Event): void {
    const el = e.target as HTMLSelectElement;
    if (el.dataset.brainOf) {
      const p = this.sim.get(Number(el.dataset.brainOf));
      if (p?.alive && p.brain !== "human") p.brain = el.value as BrainKind;
    }
  }

  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement;
    if (el.id === "tv-search") {
      this.search = el.value;
      const box = this.dash.querySelector("#tv-people");
      if (box) box.innerHTML = this.peopleTable();
    }
  }

  // ---------- the world dashboard ----------

  private renderDash(): void {
    const tabs: [Tab, string][] = [["world", "World"], ["people", "People"], ["economy", "Economy"], ["power", "Power"], ["history", "History"], ["brains", "Brains"]];
    const head =
      `<div style="display:flex;justify-content:space-between;align-items:baseline"><h3>Taraverse</h3><span class="tv-muted">${this.sim.clock()} · J closes</span></div>` +
      `<div class="tv-tabs">${tabs.map(([k, l]) => `<button class="tv-btn ${this.tab === k ? "on" : ""}" data-tab="${k}">${l}</button>`).join("")}</div>`;
    const body: Record<Tab, () => string> = {
      world: () => this.world(),
      people: () => this.people(),
      economy: () => this.economy(),
      power: () => this.power(),
      history: () => this.history(),
      brains: () => this.brainsTab(),
    };
    this.dash.innerHTML = head + body[this.tab]();
  }

  private world(): string {
    const all = this.sim.living();
    const ages = all.map((p) => this.sim.age(p));
    const n = (f: (p: Person) => boolean) => all.filter(f).length;
    const st = this.sim.stats;
    const last = st[st.length - 1];
    const stat = (label: string, v: string | number, cls = "") => `<span class="tv-stat"><b class="${cls}">${v}</b><span class="tv-muted">${label}</span></span>`;
    return (
      `<h4>Time</h4><div>${this.sim.clock()} · a year is ${YEAR_DAYS} days</div>` +
      `<div>${[1, 10, 60, 600].map((s) => `<button class="tv-btn ${this.sim.speed === s ? "on" : ""}" data-speed="${s}">×${s}</button>`).join("")} <span class="tv-muted">×1: a game minute each second</span></div>` +
      `<h4>Population</h4>` +
      stat("alive", all.length) + stat("children", ages.filter((a) => a < 16).length) + stat("adults", ages.filter((a) => a >= 16 && a < 60).length) + stat("elders", ages.filter((a) => a >= 60).length) +
      `<br>` + stat("born today", this.sim.today.born, "tv-good") + stat("died today", this.sim.today.died, "tv-bad") + stat("born yesterday", last?.born ?? 0) + stat("died yesterday", last?.died ?? 0) +
      `<h4>Who drives the bodies</h4>` + stat("players", n((p) => p.brain === "human")) + stat("rules", n((p) => p.brain === "rules")) + stat("AI models", n((p) => p.brain === "model")) +
      `<h4>Population by day</h4>${spark(st.map((s) => s.pop), "#79c0ff")}` +
      `<h4>Average food (100 = full)</h4>${spark(st.map((s) => s.hunger), "#e3b341")}` +
      `<h4>Your soul</h4><div>Life ${this.sim.lives} · karma ${this.sim.karma} · ${this.sim.people.filter((p) => !p.alive).length} people have died since the world began</div>` +
      `<div style="margin-top:14px"><button class="tv-btn warn" data-act="dash-wipe">Start a new world</button></div>`
    );
  }

  private peopleTable(): string {
    const q = this.search.trim().toLowerCase();
    const rows = this.sim
      .living()
      .filter((p) => !q || `${p.first} ${p.last} ${p.town} ${p.job}`.toLowerCase().includes(q))
      .slice(0, 60)
      .map(
        (p) =>
          `<tr><td><span class="tv-link" data-person="${p.id}">${esc(this.sim.name(p))}</span></td><td>${Math.floor(this.sim.age(p))}</td><td>${esc(this.sim.town(p).name)}</td><td>${p.job}</td>` +
          `<td>${Math.floor(p.money)}</td><td class="${p.hunger < 25 ? "tv-bad" : ""}">${Math.round(p.hunger)}</td><td>${p.doing}</td>` +
          `<td>${p.brain === "human" ? "player" : `<select class="tv-input" style="width:auto;margin:0;padding:2px" data-brain-of="${p.id}"><option value="rules" ${p.brain === "rules" ? "selected" : ""}>rules</option><option value="model" ${p.brain === "model" ? "selected" : ""}>AI</option></select>`}</td>` +
          `<td><span class="tv-link" data-go="${p.id}">go</span></td></tr>`,
      )
      .join("");
    return `<table class="tv-table"><tr><th>Name</th><th>Age</th><th>Town</th><th>Job</th><th>Coins</th><th>Food</th><th>Doing</th><th>Brain</th><th></th></tr>${rows}</table>`;
  }

  private people(): string {
    return `<input id="tv-search" class="tv-input" placeholder="Find someone by name, town or job" value="${esc(this.search)}"><div id="tv-people">${this.peopleTable()}</div>`;
  }

  private economy(): string {
    const st = this.sim.stats;
    const fams = new Map<string, number>();
    for (const p of this.sim.living()) fams.set(p.last, (fams.get(p.last) ?? 0) + p.money);
    const rich = [...fams].sort((a, b) => b[1] - a[1]).slice(0, 6);
    return (
      `<h4>Markets</h4><table class="tv-table"><tr><th>Town</th><th>People</th><th>Meal price</th><th>Food in stock</th><th>Treasury</th></tr>` +
      this.sim.towns.map((t) => `<tr><td>${esc(t.name)}</td><td>${this.sim.townsfolk(t.id).length}</td><td>${Math.ceil(t.price)}</td><td class="${t.stock < this.sim.townsfolk(t.id).length * 0.5 ? "tv-bad" : ""}">${Math.floor(t.stock)}</td><td>${Math.floor(t.treasury)}</td></tr>`).join("") +
      `</table><h4>Average meal price by day</h4>${spark(st.map((s) => s.price), "#ffa657")}` +
      `<h4>Coins in the world</h4>${spark(st.map((s) => s.money), "#7ee787")}` +
      `<h4>Richest families</h4>${rich.map(([n, m]) => `<div>${esc(n)} <span class="tv-muted">${Math.floor(m)} coins</span></div>`).join("")}`
    );
  }

  private power(): string {
    const next = YEAR_DAYS - (this.sim.day % YEAR_DAYS);
    return (
      `<div class="tv-muted">Each town chooses the adult it thinks most of at the start of every year (next in ${next} day${next === 1 ? "" : "s"}), or at once when its leader dies. The leader sets the tax.</div>` +
      `<table class="tv-table" style="margin-top:8px"><tr><th>Town</th><th>Leader</th><th>Tax</th><th>Treasury</th></tr>` +
      this.sim.towns.map((t) => {
        const l = this.sim.get(t.leader);
        return `<tr><td>${esc(t.name)}</td><td>${l ? `<span class="tv-link" data-person="${l.id}">${esc(this.sim.name(l))}</span>${l.brain === "model" ? " · AI" : l.brain === "human" ? " · you" : ""}` : "none"}</td><td>${Math.round(t.tax * 100)}%</td><td>${Math.floor(t.treasury)}</td></tr>`;
      }).join("") +
      `</table><h4>Recent</h4><div class="tv-feed">${this.feed((e) => e.kind === "power" || e.kind === "crime", 20)}</div>`
    );
  }

  private feed(f: (e: { kind: string }) => boolean, n: number): string {
    return this.sim.history
      .filter(f)
      .slice(-n)
      .reverse()
      .map((e) => `<div><span class="tv-muted">Y${Math.floor(e.at / (DAY * YEAR_DAYS)) + 1} d${(Math.floor(e.at / DAY) % YEAR_DAYS) + 1}</span> ${esc(e.text)}</div>`)
      .join("");
  }

  private history(): string {
    return `<div class="tv-feed">${this.feed(() => true, 120)}</div>`;
  }

  private brainsTab(): string {
    const b = this.brains;
    return (
      `<div class="tv-muted">Any body can be driven by a language model instead of the rules. It sees only what the body sees and can only do what anyone can do. Any OpenAI-compatible endpoint works. You pay for its calls; the key stays in this tab's memory and is never saved.</div>` +
      `<h4>Model</h4><label>Address<input id="tv-url" class="tv-input" placeholder="https://api.openai.com/v1" value="${esc(b.config.url)}"></label>` +
      `<label>Model<input id="tv-model" class="tv-input" placeholder="gpt-4.1-mini" value="${esc(b.config.model)}"></label>` +
      `<label>Key<input id="tv-key" type="password" class="tv-input" placeholder="${b.config.key ? "set (hidden)" : "your API key"}"></label>` +
      `<button class="tv-btn on" data-act="dash-key">Use this model</button> <span class="${b.ready ? "tv-good" : "tv-muted"}">${b.ready ? "ready" : "not set"}</span>` +
      `<div class="tv-muted" style="margin-top:6px">${b.calls} calls · ${b.errors} failed${b.lastError ? ` · last error: ${esc(b.lastError)}` : ""}</div>` +
      `<h4>Bodies</h4><button class="tv-btn" data-act="dash-agents">Give 3 random adults an AI mind</button><button class="tv-btn" data-act="dash-rules">Everyone back to rules</button>` +
      `<h4>What they decided</h4><div class="tv-feed">${b.thoughts.map((t) => `<div><b>${esc(t.who)}</b> → ${t.did}${t.said ? ` · “${esc(t.said)}”` : ""}</div>`).join("") || `<span class="tv-muted">Nothing yet.</span>`}</div>`
    );
  }
}
