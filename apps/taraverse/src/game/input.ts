export class Input {
  private keys = new Set<string>();
  /** While true (dialogue, cutscenes) movement input reads as idle. */
  locked = false;

  constructor() {
    window.addEventListener("keydown", (e) => {
      this.keys.add(e.code);
      if (e.code === "Space") e.preventDefault();
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.keys.clear());
  }

  down(code: string): boolean {
    return this.keys.has(code);
  }

  /** The first connected gamepad with a standard layout, if any. */
  pad(): Gamepad | undefined {
    for (const p of navigator.getGamepads?.() ?? []) if (p?.connected && p.mapping === "standard") return p;
    return undefined;
  }

  /** Movement axes: x = right, y = forward. */
  axes(): { x: number; y: number } {
    if (this.locked) return { x: 0, y: 0 };
    let x = (this.down("KeyD") || this.down("ArrowRight") ? 1 : 0) - (this.down("KeyA") || this.down("ArrowLeft") ? 1 : 0);
    let y = (this.down("KeyW") || this.down("ArrowUp") ? 1 : 0) - (this.down("KeyS") || this.down("ArrowDown") ? 1 : 0);
    const p = this.pad();
    if (p) {
      if (x === 0) x = deadzone(p.axes[0] ?? 0);
      if (y === 0) y = -deadzone(p.axes[1] ?? 0);
    }
    return { x, y };
  }

  /**
   * Car controls. Keyboard: W/S pedals, A/D steer, Space handbrake.
   * Gamepad: left stick steers, RT throttle, LT brake (and reverse), A or RB handbrake.
   * `analog` is true while the pad is steering, so the car can skip the keyboard steering ramp.
   */
  drive(): { throttle: number; brake: number; steer: number; handbrake: boolean; analog: boolean } {
    if (this.locked) return { throttle: 0, brake: 0, steer: 0, handbrake: false, analog: false };
    const a = this.axes();
    let throttle = Math.max(0, a.y);
    let brake = Math.max(0, -a.y);
    let steer = a.x;
    let handbrake = this.down("Space");
    let analog = false;
    const p = this.pad();
    if (p) {
      throttle = Math.max(throttle, p.buttons[7]?.value ?? 0);
      brake = Math.max(brake, p.buttons[6]?.value ?? 0);
      const s = deadzone(p.axes[0] ?? 0);
      if (s !== 0) {
        steer = Math.sign(s) * s * s; // finer control around the centre
        analog = true;
      }
      handbrake ||= !!(p.buttons[0]?.pressed || p.buttons[5]?.pressed);
    }
    return { throttle, brake, steer, handbrake, analog };
  }

  get run(): boolean {
    return !this.locked && (this.down("ShiftLeft") || this.down("ShiftRight"));
  }

  get jump(): boolean {
    return !this.locked && this.down("Space");
  }
}

function deadzone(v: number, dz = 0.15): number {
  return Math.abs(v) < dz ? 0 : (v - Math.sign(v) * dz) / (1 - dz);
}
