import { mulberry32 } from "../game/rand";
import { FIRST_F, FIRST_M, LAST } from "./names";

/**
 * The living world, as data only (no Babylon): people with bodies, needs, families, jobs and money, towns with
 * markets and leaders, and the clock. It knows nothing about who drives each body: a body has a brain kind, and
 * every brain picks from the same actions under the same rules. Nothing here draws; the 3D bodies near the player
 * (bodies.ts) and the dashboard (ui.ts) read it. Kept free of the engine so it can move to a server later.
 *
 * Coordinates are map metres (as terrain.ts), not local scene coordinates.
 */

export const DAY = 1440; // game minutes
export const YEAR_DAYS = 12;
export const YEAR = DAY * YEAR_DAYS;
const TICK = 10; // game minutes per simulation step

export const DOINGS = ["sleep", "work", "eat", "shop", "social", "home", "play"] as const;
export type Doing = (typeof DOINGS)[number];
export const JOBS = ["farmer", "fisher", "worker", "guard"] as const;
export type Job = (typeof JOBS)[number] | "none";
/** Who drives a body: the player, the built-in rules, or a language model. */
export type BrainKind = "human" | "rules" | "model";
export interface Pt { x: number; z: number }

export interface Person {
  id: number;
  first: string;
  last: string;
  sex: "f" | "m";
  born: number; // game minute
  alive: boolean;
  died?: number;
  cause?: string;
  mother?: number;
  father?: number;
  partner?: number;
  kids: number[];
  town: string;
  home: Pt;
  work: Pt;
  /** Where the body is (or is heading). */
  at: Pt;
  job: Job;
  hunger: number; // 100 = full, 0 = starving
  energy: number; // 100 = rested
  health: number;
  money: number; // game coins (not Tara credit)
  food: number; // meals carried
  brain: BrainKind;
  greed: number; // 0..1
  kind: number;
  brave: number;
  likes: Record<number, number>; // -100..100, what this person thinks of another
  doing: Doing;
  say?: string;
  sayUntil?: number;
  memory: string[];
}

export interface Town {
  id: string;
  name: string;
  market: Pt;
  stock: number; // meals in the market
  price: number; // coins a meal
  treasury: number;
  tax: number; // share of savings above 20 coins taken each day... per year, spread over days
  leader?: number;
}

export interface TownSpec { id: string; name: string; market: Pt; homes: Pt[]; works: Pt[]; size: number }
export interface Snapshot { day: number; pop: number; born: number; died: number; price: number; money: number; hunger: number; humans: number; agents: number }
export type EventKind = "birth" | "death" | "marriage" | "power" | "economy" | "soul" | "crime" | "say";
export interface WorldEvent { at: number; kind: EventKind; text: string }

/** A brain other than the rules (a model): may return an action for a person, or nothing to let the rules decide. */
export interface Planner { plan(sim: Sim, p: Person): Doing | undefined }

const SAVE_KEY = "taraverse.world.v1";
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class Sim {
  minute = 8 * 60;
  /** Game minutes per real second. */
  speed = 1;
  people: Person[] = [];
  towns: Town[] = [];
  history: WorldEvent[] = [];
  stats: Snapshot[] = [];
  today = { born: 0, died: 0 };
  /** The soul's current body. */
  player?: number;
  lives = 0;
  karma = 0;
  nextId = 1;
  /** Where the player's body is now (map), set by the game each frame. */
  playerAt?: Pt;
  planner?: Planner;
  /** The soul's body died; `next` is the body it is reborn into. */
  onPlayerDeath?: (dead: Person, next: Person) => void;
  private index = new Map<number, Person>();
  private byTown = new Map<string, Person[]>();
  private acc = 0;
  private rand: () => number;

  constructor(seed = Date.now()) {
    this.rand = mulberry32(seed);
  }

  // ---------- reading ----------

  get hour(): number {
    return (this.minute % DAY) / 60;
  }
  get day(): number {
    return Math.floor(this.minute / DAY);
  }
  get year(): number {
    return Math.floor(this.minute / YEAR) + 1;
  }
  /** "Year 3, day 7 · 14:20" */
  clock(): string {
    const h = Math.floor(this.hour), m = Math.floor(this.minute % 60);
    return `Year ${this.year}, day ${(this.day % YEAR_DAYS) + 1} · ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  get(id: number | undefined): Person | undefined {
    return id === undefined ? undefined : this.index.get(id);
  }
  get me(): Person | undefined {
    return this.get(this.player);
  }
  age(p: Person): number {
    return ((p.died ?? this.minute) - p.born) / YEAR;
  }
  name(p: Person | undefined): string {
    return p ? `${p.first} ${p.last}` : "nobody";
  }
  town(p: Person): Town {
    return this.towns.find((t) => t.id === p.town) ?? this.towns[0]!;
  }
  living(): Person[] {
    return this.people.filter((p) => p.alive);
  }
  townsfolk(town: string): Person[] {
    return this.byTown.get(town) ?? [];
  }
  /** What `other` is to `p` ("mother", "brother", "wife"...), or undefined if not close family. */
  relation(p: Person, other: Person): string | undefined {
    const f = other.sex === "f";
    if (p.mother === other.id) return "mother";
    if (p.father === other.id) return "father";
    if (p.partner === other.id) return f ? "wife" : "husband";
    if (other.mother === p.id || other.father === p.id) return f ? "daughter" : "son";
    if ((p.mother !== undefined && p.mother === other.mother) || (p.father !== undefined && p.father === other.father)) return f ? "sister" : "brother";
    const parents = [this.get(p.mother), this.get(p.father)];
    if (parents.some((q) => q && (q.mother === other.id || q.father === other.id))) return f ? "grandmother" : "grandfather";
    return undefined;
  }
  family(p: Person): { who: Person; rel: string }[] {
    const ids = new Set<number>([p.mother, p.father, p.partner, ...p.kids].filter((x): x is number => x !== undefined));
    for (const q of [this.get(p.mother), this.get(p.father)]) if (q) for (const k of q.kids) if (k !== p.id) ids.add(k);
    const out: { who: Person; rel: string }[] = [];
    for (const id of ids) {
      const who = this.get(id);
      const rel = who && this.relation(p, who);
      if (who && rel) out.push({ who, rel });
    }
    return out;
  }
  private related(a: Person, b: Person): boolean {
    return a.id === b.id || this.relation(a, b) !== undefined;
  }

  // ---------- making the world ----------

  static create(specs: TownSpec[], seed = 7): Sim {
    const sim = new Sim(seed);
    for (const t of specs) {
      sim.towns.push({ id: t.id, name: t.name, market: t.market, stock: t.size * 3, price: 5, treasury: 40 * t.size, tax: 0.08 });
      sim.seedTown(t);
    }
    sim.reindex();
    for (const t of sim.towns) sim.elect(t, true);
    sim.log("power", `The world begins. ${sim.living().length} people live on the island.`);
    return sim;
  }

  private seedTown(t: TownSpec): void {
    const r = this.rand;
    let homeI = 0;
    const start = this.people.length;
    const nextHome = () => t.homes[homeI++ % t.homes.length]!;
    const household = (founder: Person | undefined, ageA: number, depth: number) => {
      const home = nextHome();
      const sexA = founder?.sex ?? (r() < 0.5 ? "f" : "m");
      const a = founder ?? this.born(t, sexA, ageA, LAST[Math.floor(r() * LAST.length)]!, home);
      a.home = home;
      a.at = { ...home };
      const b = this.born(t, sexA === "f" ? "m" : "f", clamp(ageA + (r() * 8 - 4), 18, 90), LAST[Math.floor(r() * LAST.length)]!, home);
      a.partner = b.id;
      b.partner = a.id;
      const mother = a.sex === "f" ? a : b, father = a.sex === "f" ? b : a;
      const most = this.age(mother) - 18;
      const n = most <= 0 ? 0 : Math.floor(r() * 4.5);
      for (let k = 0; k < n; k++) {
        const kidAge = r() * Math.min(most, 24);
        const kid = this.born(t, r() < 0.5 ? "f" : "m", kidAge, father.last, home, mother, father);
        if (kidAge >= 21 && depth < 3 && r() < 0.65 && this.people.length - start < t.size) household(kid, kidAge, depth + 1);
      }
    };
    while (this.people.length - start < t.size) household(undefined, 46 + r() * 22, 0);
  }

  /** A new person, `age` years old today. */
  private born(t: TownSpec | Town, sex: "f" | "m", age: number, last: string, home: Pt, mother?: Person, father?: Person): Person {
    const r = this.rand;
    const works = "works" in t ? t.works : undefined;
    const p: Person = {
      id: this.nextId++,
      first: (sex === "f" ? FIRST_F : FIRST_M)[Math.floor(r() * FIRST_F.length)]!,
      last,
      sex,
      born: this.minute - age * YEAR,
      alive: true,
      mother: mother?.id,
      father: father?.id,
      kids: [],
      town: t.id,
      home: { ...home },
      work: works ? { ...works[Math.floor(r() * works.length)]! } : { ...(father ?? mother)?.work ?? home },
      at: { ...home },
      job: "none",
      hunger: 60 + r() * 40,
      energy: 60 + r() * 40,
      health: 100,
      money: age >= 16 ? Math.round(15 + r() * 60) : 0,
      food: age >= 12 ? 2 : 0,
      brain: "rules",
      greed: r(),
      kind: r(),
      brave: r(),
      likes: {},
      doing: "home",
      memory: [],
    };
    if (age >= 16 && age < 68) p.job = this.pickJob(t.id);
    mother?.kids.push(p.id);
    father?.kids.push(p.id);
    this.people.push(p);
    this.index.set(p.id, p);
    return p;
  }

  private pickJob(town: string): Job {
    const t = this.towns.find((x) => x.id === town);
    const folk = this.townsfolk(town).length || 1;
    const hungry = t && t.stock < folk * 1.5;
    const r = this.rand();
    if (hungry) return r < 0.55 ? "farmer" : r < 0.8 ? "fisher" : "worker";
    return r < 0.38 ? "farmer" : r < 0.55 ? "fisher" : r < 0.88 ? "worker" : "guard";
  }

  private reindex(): void {
    this.index.clear();
    this.byTown.clear();
    for (const p of this.people) {
      this.index.set(p.id, p);
      if (!p.alive) continue;
      let list = this.byTown.get(p.town);
      if (!list) this.byTown.set(p.town, (list = []));
      list.push(p);
    }
  }

  // ---------- souls ----------

  /**
   * The soul enters a new body: a living youth (14 to 30), most often a relative of the last body. Karma leans
   * the draw: good souls toward families with more, bad ones toward families with less.
   */
  reborn(): Person {
    const last = this.me;
    const youths = this.living().filter((p) => p.brain !== "human" && this.age(p) >= 14 && this.age(p) <= 30);
    const pool = youths.length ? youths : this.living().filter((p) => p.brain !== "human");
    const kin = last ? pool.filter((p) => this.related(p, last)) : [];
    let pick: Person;
    if (kin.length && this.rand() < 0.6) pick = kin[Math.floor(this.rand() * kin.length)]!;
    else {
      const sorted = [...pool].sort((a, b) => a.money - b.money);
      const lean = clamp(0.5 + this.karma / 100, 0.05, 0.95);
      const i = clamp(Math.floor((lean + (this.rand() - 0.5) * 0.6) * sorted.length), 0, sorted.length - 1);
      pick = sorted[i]!;
    }
    pick.brain = "human";
    pick.doing = "home";
    this.player = pick.id;
    this.lives++;
    this.log("soul", `A soul wakes in ${this.name(pick)}, ${Math.floor(this.age(pick))}, of ${this.town(pick).name}.`);
    return pick;
  }

  /** The soul leaves its body (which goes back to the rules) and takes over another living one. */
  possess(p: Person): void {
    if (!p.alive || p.id === this.player) return;
    const old = this.me;
    if (old?.alive) {
      old.brain = "rules";
      old.doing = "home";
    }
    p.brain = "human";
    p.doing = "home";
    this.player = p.id;
    this.log("soul", `A soul moves from ${this.name(old)} into ${this.name(p)}.`);
  }

  // ---------- time ----------

  /** Runs the world for `realDt` seconds. Returns how many steps ran. */
  advance(realDt: number): number {
    const asleep = this.me?.doing === "sleep";
    this.acc += realDt * this.speed * (asleep ? 60 : 1);
    let n = 0;
    while (this.acc >= TICK && n < 60) {
      this.acc -= TICK;
      this.tick();
      n++;
    }
    if (n === 60) this.acc = 0; // far behind: drop the backlog
    return n;
  }

  private tick(): void {
    this.minute += TICK;
    for (const p of this.people) if (p.alive) this.live(p);
    if (this.minute % DAY < TICK) this.daily();
  }

  private live(p: Person): void {
    const asleep = p.doing === "sleep";
    p.hunger = Math.max(0, p.hunger - (asleep ? 0.35 : 0.6));
    p.energy = clamp(p.energy + (asleep ? 2.4 : -0.7), 0, 100);
    if (p.hunger <= 0) p.health -= 0.6;
    else if (p.energy <= 0) p.health -= 0.2;
    else if (p.hunger > 30) p.health = Math.min(100, p.health + 0.25);
    if (p.health <= 0) return this.die(p, p.hunger <= 0 ? "starved" : "collapsed from exhaustion");

    if (p.brain === "human") {
      if (this.playerAt) p.at = { ...this.playerAt };
      if (p.doing !== "sleep") {
        const atWork = p.job !== "none" && Math.hypot(p.at.x - p.work.x, p.at.z - p.work.z) < 80 && this.hour >= 8 && this.hour < 17;
        p.doing = atWork ? "work" : "home";
        if (atWork) this.work(p);
      }
      return;
    }

    let d = (p.brain === "model" && this.planner?.plan(this, p)) || this.rules(p);
    if (d === "eat") {
      this.eat(p);
      d = this.rules(p);
      if (d === "eat") d = "home";
    }
    if (d !== p.doing) {
      p.doing = d;
      p.at = this.place(p, d);
    }
    if (d === "work") this.work(p);
    else if (d === "shop") this.shop(p);
    else if (d === "social") this.socialise(p);
  }

  /** The built-in brain: needs first, then the hour of the day. */
  rules(p: Person): Doing {
    const h = this.hour, age = this.age(p);
    const night = h >= 22 || h < 6;
    if (p.doing === "sleep" && p.hunger > 15 && (night || p.energy < 70)) return "sleep";
    if (p.energy < 10) return "sleep";
    if (p.hunger < 40) {
      if (p.food >= 1 || this.askFamily(p, false)) return "eat";
      const t = this.town(p);
      if (t.stock >= 1 && (p.money >= Math.ceil(t.price) || p.hunger < 25)) return "shop"; // the town feeds the hungry poor
      if (age >= 14 && p.hunger < 20 && p.greed > 0.6) this.steal(p);
      if (p.food >= 1) return "eat";
    }
    if (night) return "sleep";
    if (age < 16) return h < 8 || h >= 18 ? "home" : "play";
    if (p.food > 6 || (p.food < 2 && p.money > this.town(p).price * 3 && h >= 16)) return "shop";
    if (p.job !== "none" && h >= 8 && h < 17 && age < 68) return "work";
    if (h >= 17 && h < 21) return "social";
    return "home";
  }

  private place(p: Person, d: Doing): Pt {
    // A fixed scatter per person so people do not stand inside each other.
    const a = (p.id * 2.399) % (Math.PI * 2), k = ((p.id * 7919) % 100) / 100;
    const off = (c: Pt, r: number): Pt => ({ x: c.x + Math.sin(a) * r * (0.3 + k), z: c.z + Math.cos(a) * r * (0.3 + k) });
    if (d === "work") return off(p.work, 10);
    if (d === "shop" || d === "social") return off(this.town(p).market, 12);
    if (d === "play") return off(p.home, 12);
    return off(p.home, 2.5);
  }

  // ---------- actions (the same for every brain) ----------

  eat(p: Person): boolean {
    if (p.food < 1 && !this.askFamily(p, true)) return false;
    p.food -= 1;
    p.hunger = Math.min(100, p.hunger + 45);
    return true;
  }

  /** A relative with food to spare gives a meal (parents always feed their children). */
  private askFamily(p: Person, take: boolean): boolean {
    for (const { who, rel } of this.family(p)) {
      if (!who.alive || who.food < 2) continue;
      const parent = rel === "mother" || rel === "father";
      if (!parent && who.kind < 0.3 && this.age(p) >= 16) continue;
      if (take) {
        who.food -= 1;
        p.food += 1;
      }
      return true;
    }
    return false;
  }

  private work(p: Person): void {
    const t = this.town(p);
    if (p.job === "farmer" || p.job === "fisher") p.food += 0.15;
    else if (p.job === "worker" || p.job === "guard") {
      // Wages come out of a share of the treasury, so a poor town pays less rather than nothing at all.
      const pay = Math.min(t.treasury * 0.004, p.job === "worker" ? 0.5 : 0.4);
      t.treasury -= pay;
      p.money += pay;
    }
  }

  /** At the market: sell spare food, buy what is needed. */
  shop(p: Person): void {
    const t = this.town(p);
    const price = Math.ceil(t.price);
    if (p.food > 4) {
      // The market always takes the surplus and pays what it can afford.
      const n = Math.floor(p.food - 3);
      const pay = Math.min(n * price * 0.8, t.treasury * 0.5);
      p.food -= n;
      t.stock += n;
      p.money += pay;
      t.treasury -= pay;
    } else if (p.food < 3) {
      const n = Math.min(3 - Math.floor(p.food), Math.floor(p.money / price), Math.floor(t.stock));
      if (n > 0) {
        p.food += n;
        t.stock -= n;
        p.money -= n * price;
        t.treasury += n * price;
      } else if (p.hunger < 25 && p.food < 1 && t.stock >= 1) {
        // Relief: a meal from the town's store for someone who cannot pay.
        p.food += 1;
        t.stock -= 1;
      }
    }
  }

  /** Buys or sells one meal at the market (the player's market buttons). */
  trade(p: Person, buy: boolean): string {
    const t = this.town(p);
    const price = Math.ceil(t.price);
    if (buy) {
      if (t.stock < 1) return "The market has no food.";
      if (p.money < price) return `A meal costs ${price} coins.`;
      p.money -= price;
      t.treasury += price;
      t.stock -= 1;
      p.food += 1;
      return `Bought a meal for ${price}.`;
    }
    if (p.food < 1) return "You have no food to sell.";
    const pay = Math.floor(price * 0.8);
    if (t.treasury < pay) return "The market cannot pay.";
    p.food -= 1;
    t.stock += 1;
    p.money += pay;
    t.treasury -= pay;
    return `Sold a meal for ${pay}.`;
  }

  private socialise(p: Person): void {
    const folk = this.townsfolk(p.town);
    if (folk.length < 2 || this.rand() > 0.5) return;
    const out = folk.filter((o) => o.doing === "social" && o.id !== p.id);
    const o = out[Math.floor(this.rand() * out.length)];
    if (!o) return;
    this.like(p, o, 2 + p.kind * 4);
    this.like(o, p, 2 + o.kind * 4);
    const single = (x: Person) => !this.get(x.partner)?.alive && this.age(x) >= 18 && this.age(x) <= 55;
    if (single(p) && single(o) && !this.related(p, o) && (p.likes[o.id] ?? 0) >= 35 && (o.likes[p.id] ?? 0) >= 35) this.marry(p, o);
  }

  like(p: Person, o: Person, by: number): void {
    p.likes[o.id] = clamp((p.likes[o.id] ?? 0) + by, -100, 100);
    const keys = Object.keys(p.likes);
    if (keys.length > 30) {
      // Forget the person thought of least strongly.
      let weakest = keys[0]!;
      for (const k of keys) if (Math.abs(p.likes[+k]!) < Math.abs(p.likes[+weakest]!) && +k !== p.partner) weakest = k;
      delete p.likes[+weakest];
    }
  }

  private marry(a: Person, b: Person): void {
    a.partner = b.id;
    b.partner = a.id;
    const [mover, stay] = this.age(a) < this.age(b) ? [a, b] : [b, a];
    mover.home = { ...stay.home };
    mover.town = stay.town;
    this.log("marriage", `${this.name(a)} and ${this.name(b)} married in ${this.town(stay).name}.`);
  }

  private steal(p: Person): void {
    const folk = this.townsfolk(p.town).filter((v) => v.id !== p.id && v.food >= 2 && !this.related(p, v));
    const v = folk[Math.floor(this.rand() * folk.length)];
    if (!v) return;
    v.food -= 1;
    p.food += 1;
    this.like(v, p, -40);
    this.remember(v, `${this.name(p)} stole my food`);
    if (this.rand() < 0.3) this.log("crime", `${this.name(p)} stole food from ${this.name(v)} in ${this.town(p).name}.`);
  }

  /** The player gives a meal to someone. */
  give(from: Person, to: Person): string {
    if (from.food < 1) return "You have no food.";
    from.food -= 1;
    to.food += 1;
    this.like(to, from, 15);
    this.karma += 2;
    this.remember(to, `${this.name(from)} gave me food`);
    return `${to.first} thanks you.`;
  }

  /** The player buys a meal from someone who has spare. */
  buyFrom(buyer: Person, seller: Person): string {
    const price = Math.ceil(this.town(seller).price * 1.2);
    if (seller.food < 3) return `${seller.first} has none to spare.`;
    if (buyer.money < price) return `${seller.first} wants ${price} coins.`;
    seller.food -= 1;
    buyer.food += 1;
    buyer.money -= price;
    seller.money += price;
    this.like(seller, buyer, 3);
    return `Bought a meal from ${seller.first} for ${price}.`;
  }

  /** One person strikes another. Children cannot be hurt. Everyone near sees it. */
  attack(a: Person, v: Person): string {
    if (this.age(v) < 14) return "You cannot hurt a child.";
    v.health -= 35;
    this.like(v, a, -60);
    this.remember(v, `${this.name(a)} attacked me`);
    for (const w of this.townsfolk(v.town)) if (w !== v && w !== a && Math.hypot(w.at.x - v.at.x, w.at.z - v.at.z) < 60) this.like(w, a, -25);
    if (a.brain === "human") this.karma -= 5;
    if (v.health > 0) return `${v.first} is hurt.`;
    this.die(v, `killed by ${this.name(a)}`);
    if (a.brain === "human") this.karma -= 20;
    for (const { who } of this.family(v)) if (who.alive) {
      this.like(who, a, -80);
      this.remember(who, `${this.name(a)} killed my ${this.relation(who, v)}`);
    }
    return `${v.first} is dead.`;
  }

  /** Someone says something (shown over them and in the history). Model text is kept short. */
  say(p: Person, text: string): void {
    p.say = text.slice(0, 140);
    p.sayUntil = this.minute + 90;
  }

  remember(p: Person, what: string): void {
    p.memory.push(what);
    if (p.memory.length > 8) p.memory.shift();
  }

  // ---------- life and death ----------

  die(p: Person, cause: string): void {
    if (!p.alive) return;
    p.alive = false;
    p.died = this.minute;
    p.cause = cause;
    p.health = 0;
    this.today.died++;
    // What they had goes to their children, else their partner, else the town.
    const heirs = p.kids.map((k) => this.get(k)).filter((k): k is Person => !!k?.alive);
    const partner = this.get(p.partner);
    const to = heirs.length ? heirs : partner?.alive ? [partner] : [];
    if (to.length) for (const h of to) {
      h.money += p.money / to.length;
      h.food += p.food / to.length;
    }
    else this.town(p).treasury += p.money;
    p.money = 0;
    p.food = 0;
    for (const { who, rel } of this.family(p)) if (who.alive) this.remember(who, `my ${rel === "wife" || rel === "husband" ? "partner" : rel} ${p.first} died`);
    this.log("death", `${this.name(p)} died at ${Math.floor(this.age(p))}, ${cause}.`);
    this.reindex();
    const t = this.town(p);
    if (t.leader === p.id) {
      this.log("power", `${t.name} has lost its leader.`);
      this.elect(t, true);
    }
    if (p.brain === "human") {
      const next = this.reborn();
      this.onPlayerDeath?.(p, next);
    }
  }

  private daily(): void {
    const living = this.living();
    const towns = new Map(this.towns.map((t) => [t.id, t]));
    for (const p of living) {
      const age = this.age(p);
      if (age > 60 && this.rand() < 0.0006 * Math.exp((age - 60) / 6)) {
        this.die(p, "of old age");
        continue;
      }
      // Grown up: a job.
      if (p.job === "none" && age >= 16 && age < 16 + 1 / YEAR_DAYS + 0.01) p.job = this.pickJob(p.town);
      // Taxes on savings, to the town.
      const t = towns.get(p.town)!;
      if (p.money > 20) {
        const due = ((p.money - 20) * t.tax) / YEAR_DAYS;
        p.money -= due;
        t.treasury += due;
      }
    }
    // Births: a couple with room for another child.
    for (const m of this.living()) {
      if (m.sex !== "f") continue;
      const f = this.get(m.partner);
      if (!f?.alive || f.sex !== "m") continue;
      const age = this.age(m);
      const kids = m.kids.filter((k) => this.get(k)?.alive).length;
      if (age < 18 || age > 45 || kids >= 5 || m.hunger < 25) continue;
      if (this.rand() < 0.08) {
        const t = towns.get(m.town)!;
        const baby = this.born(t, this.rand() < 0.5 ? "f" : "m", 0, f.last, m.home, m, f);
        baby.town = m.town;
        this.today.born++;
        this.log("birth", `${this.name(baby)} was born to ${m.first} and ${f.first} in ${t.name}.`);
      }
    }
    this.reindex();
    // Markets: prices follow what is left.
    for (const t of this.towns) {
      const want = this.townsfolk(t.id).length * 2;
      t.stock *= 0.97; // food spoils
      t.price = clamp(t.price * (t.stock < want ? 1.06 : 0.97), 1, 80);
      if (t.stock < want * 0.2) this.log("economy", `Food is short in ${t.name}: a meal costs ${Math.ceil(t.price)}.`);
    }
    if (this.day % YEAR_DAYS === 0) {
      this.log("power", `Year ${this.year} begins. Each town chooses a leader.`);
      for (const t of this.towns) this.elect(t, false);
    }
    const all = this.living();
    this.stats.push({
      day: this.day,
      pop: all.length,
      born: this.today.born,
      died: this.today.died,
      price: this.towns.reduce((s, t) => s + t.price, 0) / this.towns.length,
      money: Math.round(all.reduce((s, p) => s + p.money, 0) + this.towns.reduce((s, t) => s + t.treasury, 0)),
      hunger: all.reduce((s, p) => s + p.hunger, 0) / (all.length || 1),
      humans: all.filter((p) => p.brain === "human").length,
      agents: all.filter((p) => p.brain === "model").length,
    });
    if (this.stats.length > 120) this.stats.shift();
    this.today = { born: 0, died: 0 };
  }

  /** The adult the town thinks most of (plus a little for wealth) leads it and sets the tax. */
  private elect(t: Town, quiet: boolean): void {
    const folk = this.townsfolk(t.id);
    let best: Person | undefined, score = -Infinity;
    for (const c of folk) {
      const age = this.age(c);
      if (age < 25 || age > 80) continue;
      let s = c.money * 0.2 + this.rand() * 5;
      for (const v of folk) s += v.likes[c.id] ?? 0;
      if (s > score) {
        score = s;
        best = c;
      }
    }
    if (!best) return;
    const changed = t.leader !== best.id;
    t.leader = best.id;
    t.tax = 0.03 + best.greed * 0.12;
    if (!quiet || changed) this.log("power", `${this.name(best)} leads ${t.name} (tax ${Math.round(t.tax * 100)}%).`);
  }

  log(kind: EventKind, text: string): void {
    this.history.push({ at: this.minute, kind, text });
    if (this.history.length > 400) this.history.shift();
  }

  // ---------- saving ----------

  save(): void {
    const { minute, speed, people, towns, history, stats, player, lives, karma, nextId } = this;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ v: 1, minute, speed, people, towns, history, stats, player, lives, karma, nextId }));
    } catch {
      // Storage full or blocked: the world goes on unsaved.
    }
  }

  static load(): Sim | undefined {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return undefined;
    try {
      const d = JSON.parse(raw) as Partial<Sim> & { v: number };
      if (d.v !== 1) return undefined;
      const sim = new Sim();
      Object.assign(sim, { minute: d.minute, speed: d.speed ?? 1, people: d.people, towns: d.towns, history: d.history, stats: d.stats, player: d.player, lives: d.lives, karma: d.karma, nextId: d.nextId });
      sim.reindex();
      return sim;
    } catch {
      return undefined;
    }
  }

  static wipe(): void {
    localStorage.removeItem(SAVE_KEY);
  }
}
