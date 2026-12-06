import { heightAt, onPavement } from "./terrain";

/** Procedural WebAudio: nothing is ever silent. Ocean, wind, city hum, a slow generative pad, footsteps, splashes. */
export interface AudioState {
  x: number;
  z: number;
  speed: number; // horizontal m/s
  grounded: boolean;
  swimming: boolean;
  submerged: number;
  running: boolean;
  underwater: boolean;
}

// A minor pentatonic over a drone; notes are picked randomly so the music never loops.
const SCALE = [0, 3, 5, 7, 10, 12, 15, 17];

/** Story music moods: the same A drone with a different scale, pace and pulse. */
export type Mood = "calm" | "tense" | "sad" | "action" | "silent";
const MOODS: Record<Mood, { scale: number[]; gap: [number, number]; pulse: number; vol: number }> = {
  calm: { scale: SCALE, gap: [3, 5], pulse: 0, vol: 1 },
  tense: { scale: [0, 1, 3, 6, 7, 12, 13], gap: [1.6, 2.4], pulse: 1.1, vol: 0.9 },
  sad: { scale: [0, 2, 3, 7, 8, 12, 14, 15], gap: [3.5, 4], pulse: 0, vol: 0.85 },
  action: { scale: [0, 3, 5, 7, 10, 12], gap: [0.45, 0.5], pulse: 2.2, vol: 1.1 },
  silent: { scale: SCALE, gap: [9999, 0], pulse: 0, vol: 0 },
};

/** A playing voice line. */
export interface VoiceHandle {
  duration: number;
  stop(): void;
}
const ROOT = 110; // A2

export class GameAudio {
  private ctx!: AudioContext;
  private master!: GainNode;
  private lowpass!: BiquadFilterNode;
  private tap: MediaStreamAudioDestinationNode | undefined;
  private musicBus!: GainNode;
  private oceanGain!: GainNode;
  private windGain!: GainNode;
  private cityGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private engineOsc!: OscillatorNode;
  private engineOsc2!: OscillatorNode;
  private engineGain!: GainNode;
  private stepTimer = 0;
  private wasGrounded = true;
  private wasSwimming = false;
  private lastVy = 0;
  private nextNote = 0;
  private duckK = 1;
  private mood = MOODS.calm;
  private nextPulse = 0;
  musicOn = true;
  started = false;

  /** Must be called from a user gesture. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    this.lowpass = ctx.createBiquadFilter();
    this.lowpass.type = "lowpass";
    this.lowpass.frequency.value = 20000;
    this.master.connect(this.lowpass).connect(ctx.destination);

    // 4 s of shared white noise, looped by every noise layer.
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.oceanGain = this.noiseLayer(380, "lowpass", 0.45, 0.09, 0.22);
    this.windGain = this.noiseLayer(700, "bandpass", 0.5, 0.05, 0.08);
    this.cityGain = this.hum();

    // Engine: two detuned saws through a lowpass, silent until the car is driven.
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    const elp = ctx.createBiquadFilter();
    elp.type = "lowpass";
    elp.frequency.value = 500;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc.type = this.engineOsc2.type = "sawtooth";
    this.engineOsc.frequency.value = this.engineOsc2.frequency.value = 40;
    this.engineOsc.connect(elp);
    this.engineOsc2.connect(elp);
    elp.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.5;
    this.musicBus.connect(this.master);
    this.drone();
    this.nextNote = ctx.currentTime + 2;
  }

  /** Looping filtered noise whose cutoff and level drift slowly (waves, gusts). */
  private noiseLayer(freq: number, type: BiquadFilterType, q: number, lfoRate: number, lfoDepth: number): GainNode {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    // Slow LFO modulates the filter so it breathes like surf.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = lfoRate;
    const lfoG = ctx.createGain();
    lfoG.gain.value = freq * lfoDepth * 2;
    lfo.connect(lfoG).connect(f.frequency);
    lfo.start();
    src.connect(f).connect(g).connect(this.master);
    src.start();
    return g;
  }

  private hum(): GainNode {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = 0;
    for (const [fr, v] of [[55, 0.5], [82.5, 0.25], [110.3, 0.15]] as const) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = fr;
      const og = ctx.createGain();
      og.gain.value = v * 0.05;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 220;
      o.connect(lp).connect(og).connect(g);
      o.start();
    }
    g.connect(this.master);
    return g;
  }

  private drone(): void {
    const ctx = this.ctx;
    for (const [mult, v] of [[1, 0.06], [1.5, 0.035], [2, 0.03]] as const) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = ROOT * mult * 0.5;
      const g = ctx.createGain();
      g.gain.value = v;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.05 + mult * 0.03;
      const lg = ctx.createGain();
      lg.gain.value = v * 0.5;
      lfo.connect(lg).connect(g.gain);
      lfo.start();
      o.connect(g).connect(this.musicBus);
      o.start();
    }
  }

  private note(t: number): void {
    const ctx = this.ctx;
    const sc = this.mood.scale;
    const semis = sc[Math.floor(Math.random() * sc.length)]!;
    const f = ROOT * 2 * 2 ** (semis / 12);
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = f;
    const g = ctx.createGain();
    const len = 3 + Math.random() * 3;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.42;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    delay.connect(fb).connect(delay);
    o.connect(g);
    g.connect(this.musicBus);
    g.connect(delay);
    delay.connect(this.musicBus);
    o.start(t);
    o.stop(t + len + 0.1);
  }

  private burst(freq: number, type: BiquadFilterType, dur: number, vol: number, q = 1): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq * (0.85 + Math.random() * 0.3);
    f.Q.value = q;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 3, dur + 0.05);
  }

  private thump(freq: number, dur: number, vol: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(freq * 0.4, ctx.currentTime + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(ctx.currentTime + dur + 0.05);
  }

  private step(s: AudioState): void {
    const inCity = onPavement(s.x, s.z);
    const h = heightAt(s.x, s.z);
    const vol = s.running ? 0.22 : 0.15;
    if (s.submerged > 0.15) this.burst(900, "bandpass", 0.25, 0.12 + 0.1 * s.submerged, 0.8); // wading splash
    else if (inCity) { this.burst(2200, "bandpass", 0.07, vol, 2); this.thump(120, 0.06, vol * 0.5); } // concrete tap
    else if (h < 1.6) this.burst(1400, "lowpass", 0.14, vol * 1.1); // sand hush
    else this.burst(600, "lowpass", 0.1, vol * 1.2); // grass/dirt
  }

  update(dt: number, s: AudioState, vy: number): void {
    if (!this.started) return;
    const ctx = this.ctx;
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime;
    const h = heightAt(s.x, s.z);

    // Ocean is loud near the shore, wind rises with altitude. (No towns with ambient hum yet.)
    const shore = Math.min(1, Math.max(0, 1 - (h - 2) / 60));
    const nearWater = Math.min(1, Math.max(0, 1 - (h - 0.5) / 6));
    const dk = this.duckK;
    this.oceanGain.gain.setTargetAtTime((0.1 + 0.35 * Math.max(shore * 0.6, nearWater)) * dk, t, 0.4);
    this.windGain.gain.setTargetAtTime((0.06 + 0.14 * Math.min(1, Math.max(0, h / 1500))) * dk, t, 0.6);
    this.cityGain.gain.setTargetAtTime(0, t, 0.5);
    this.lowpass.frequency.setTargetAtTime(s.underwater ? 380 : 20000, t, 0.08);
    const m = this.mood;
    this.musicBus.gain.setTargetAtTime(this.musicOn ? (s.underwater ? 0.25 : 0.5) * m.vol * (0.55 + 0.45 * dk) : 0, t, 0.6);

    // Sparse generative notes (pace set by the mood), plus a low pulse for tense and action scenes.
    if (this.musicOn && t >= this.nextNote) {
      this.note(t + 0.05);
      if (Math.random() < 0.3) this.note(t + 0.5);
      this.nextNote = t + m.gap[0] + Math.random() * m.gap[1];
    }
    if (this.musicOn && m.pulse && t >= this.nextPulse) {
      this.pulse(t + 0.02);
      this.nextPulse = t + 1 / m.pulse;
    }

    // Footsteps: cadence follows speed, only while moving on the ground.
    if (s.grounded && !s.swimming && s.speed > 0.8) {
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.step(s);
        this.stepTimer = s.running ? 0.3 : 0.46;
      }
    } else this.stepTimer = 0.05;

    // Swim strokes.
    if (s.swimming && s.speed > 0.6) {
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.burst(1200, "bandpass", 0.35, 0.1, 0.7);
        this.stepTimer = 0.7;
      }
    }

    // Jump, landing and water entry.
    if (this.wasGrounded && !s.grounded && vy > 3) this.thump(150, 0.1, 0.12);
    if (!this.wasGrounded && s.grounded && this.lastVy < -6) {
      this.thump(90, 0.18, Math.min(0.5, -this.lastVy * 0.02));
      this.burst(500, "lowpass", 0.15, 0.2);
    }
    if (!this.wasSwimming && s.swimming) {
      this.burst(700, "lowpass", 0.7, 0.45);
      this.burst(2500, "highpass", 0.4, 0.15);
    }
    this.wasGrounded = s.grounded;
    this.wasSwimming = s.swimming;
    this.lastVy = vy;
  }

  /** Engine note follows the engine revs (share of the redline, 0..1) and throttle; off when on foot. */
  setEngine(on: boolean, revs: number, throttle: number): void {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    const rpm = 34 + Math.min(1, Math.max(0, revs)) * 150 + Math.abs(throttle) * 8;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.08);
    this.engineOsc2.frequency.setTargetAtTime(rpm * 1.007, t, 0.08);
    this.engineGain.gain.setTargetAtTime(on ? (0.07 + 0.05 * Math.abs(throttle)) * (0.4 + 0.6 * this.duckK) : 0, t, 0.15);
  }

  toggleMusic(): boolean {
    this.musicOn = !this.musicOn;
    return this.musicOn;
  }

  // ---------- story audio ----------

  /** Lowers the world sounds and music under dialogue. */
  duck(on: boolean): void {
    this.duckK = on ? 0.35 : 1;
  }

  setMood(mood: Mood): void {
    this.mood = MOODS[mood];
    if (this.started) this.nextNote = Math.min(this.nextNote, this.ctx.currentTime + 0.3);
  }

  private pulse(t: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(ROOT * 0.5, t);
    o.frequency.exponentialRampToValueAtTime(ROOT * 0.35, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.3);
    o.connect(g).connect(this.musicBus);
    o.start(t);
    o.stop(t + 0.35);
  }

  /** Loads public/<dir>/<key>.(ogg|mp3|wav) once; null when there is no such file. */
  private loading = new Map<string, Promise<AudioBuffer | null>>();

  private load(dir: string, key: string): Promise<AudioBuffer | null> {
    const id = dir + "/" + key;
    let p = this.loading.get(id);
    if (!p) {
      // All formats at once; the first real recording in ogg > mp3 > wav order wins.
      const tries = ["ogg", "mp3", "wav"].map(async (ext) => {
        try {
          const r = await fetch(`${import.meta.env.BASE_URL}${dir}/${key}.${ext}`);
          // The dev server answers missing files with index.html, so only accept real audio.
          if (!r.ok || !(r.headers.get("content-type") ?? "").startsWith("audio")) return null;
          return await r.arrayBuffer();
        } catch {
          return null;
        }
      });
      p = Promise.all(tries).then(async (found) => {
        const data = found.find((d) => d);
        if (!data) return null;
        try {
          return await this.ctx.decodeAudioData(data);
        } catch {
          return null;
        }
      });
      this.loading.set(id, p);
    }
    return p;
  }

  /** Starts fetching recorded lines ahead of time (missing ones are remembered as missing). */
  preload(keys: string[]): void {
    for (const k of keys) void this.load("voice", k);
  }

  /** Plays a recorded line from public/voice/ (radio = through a small speaker). Null if it isn't recorded. */
  async playVoice(key: string, radio = false): Promise<VoiceHandle | null> {
    if (!this.started) return null;
    const buf = await this.load("voice", key);
    if (!buf) return null;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = 1;
    let out: AudioNode = src;
    if (radio) {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1700;
      bp.Q.value = 0.9;
      out = src.connect(bp);
    }
    out.connect(g).connect(this.master);
    src.start();
    return {
      duration: buf.duration,
      stop: () => {
        g.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
        src.stop(ctx.currentTime + 0.2);
      },
    };
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType = "sine", end = freq, at = 0): void {
    const ctx = this.ctx;
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (end !== freq) o.frequency.exponentialRampToValueAtTime(end, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** A sound effect: built in (below) or public/sfx/<name>.ogg. */
  sfx(name: string, volume = 1): void {
    if (!this.started) return;
    const v = volume;
    switch (name) {
      case "radio": // squelch click and a breath of static
        this.burst(3000, "highpass", 0.18, 0.12 * v, 0.7);
        this.tone(1400, 0.06, 0.05 * v, "square");
        return;
      case "static":
        this.burst(2200, "bandpass", 1.2, 0.18 * v, 0.4);
        return;
      case "beep":
        this.tone(1320, 0.12, 0.08 * v, "sine");
        this.tone(1760, 0.14, 0.07 * v, "sine", 1760, 0.15);
        return;
      case "door":
        this.thump(160, 0.12, 0.35 * v);
        this.burst(900, "lowpass", 0.1, 0.25 * v);
        return;
      case "impact":
        this.thump(80, 0.35, 0.7 * v);
        this.burst(700, "lowpass", 0.4, 0.5 * v);
        return;
      case "explosion":
        this.thump(55, 1.4, 0.9 * v);
        this.burst(400, "lowpass", 2.2, 0.8 * v, 0.5);
        this.burst(2400, "highpass", 0.6, 0.25 * v);
        return;
      case "whoosh":
        this.burst(900, "bandpass", 0.7, 0.25 * v, 1.4);
        return;
      case "alarm":
        for (let i = 0; i < 4; i++) this.tone(880, 0.32, 0.07 * v, "square", 660, i * 0.5);
        return;
      case "sting": // a short musical accent
        for (const [s, at] of [[0, 0], [7, 0.04], [12, 0.08]] as const) this.tone(ROOT * 2 * 2 ** (s / 12), 2.4, 0.06 * v, "triangle", ROOT * 2 * 2 ** (s / 12), at);
        return;
    }
    void this.load("sfx", name).then((buf) => {
      if (!buf) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = v;
      src.connect(g).connect(this.master);
      src.start();
    });
  }

  /** The game's sound as a stream, for recording a video (none until the sound has started). */
  recordStream(): MediaStream | undefined {
    if (!this.ctx) return undefined;
    if (!this.tap) {
      this.tap = this.ctx.createMediaStreamDestination();
      this.lowpass.connect(this.tap);
    }
    return this.tap.stream;
  }
}
