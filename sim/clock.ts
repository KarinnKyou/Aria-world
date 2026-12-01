// Game time comes only from gameSeconds(); business code must never read Date.now().
export const TICK_SECONDS = 10;

export interface ClockOptions {
  readonly startMinute: number;
  readonly waitPerTickMs: number;
}

export function speedToWaitPerTickMs(speed: number, tickSeconds: number = TICK_SECONDS): number {
  if (!Number.isFinite(speed) || speed <= 0) {
    throw new Error(`speed must be a positive number, got ${speed}`);
  }
  return Math.round((tickSeconds * 1000) / speed);
}

export function formatStamp(seconds: number): string {
  const total = Math.floor(seconds);
  const hh = Math.floor(total / 3600) % 24;
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}`;
}

export interface SimClock {
  readonly tick: number;
  gameSeconds(): number;
  gameMinute(): number;
  stamp(): string;
  advance(): void;
  wait(): Promise<void>;
}

export class Clock implements SimClock {
  tick = 0;

  constructor(private readonly opts: ClockOptions) {}

  get startMinute(): number {
    return this.opts.startMinute;
  }

  get waitPerTickMs(): number {
    return this.opts.waitPerTickMs;
  }

  gameSeconds(): number {
    return this.opts.startMinute * 60 + this.tick * TICK_SECONDS;
  }

  gameMinute(): number {
    return this.gameSeconds() / 60;
  }

  stamp(): string {
    return formatStamp(this.gameSeconds());
  }

  advance(): void {
    this.tick += 1;
  }

  async wait(): Promise<void> {
    if (this.opts.waitPerTickMs <= 0) return;
    await new Promise<void>((resolve) => setTimeout(resolve, this.opts.waitPerTickMs));
  }
}

export interface WallClockOptions {
  readonly startedAtMs: number;
  readonly startMinute: number;
  readonly waitPerTickMs: number;
}

export class WallClock implements SimClock {
  tick = 0;

  constructor(private readonly opts: WallClockOptions) {}

  get waitPerTickMs(): number {
    return this.opts.waitPerTickMs;
  }

  get startedAtMs(): number {
    return this.opts.startedAtMs;
  }

  gameSeconds(): number {
    // Recomputed from Date.now() each tick; summing tick counts would drift.
    return this.opts.startMinute * 60 + (Date.now() - this.opts.startedAtMs) / 1000;
  }

  gameMinute(): number {
    return this.gameSeconds() / 60;
  }

  stamp(): string {
    return formatStamp(this.gameSeconds());
  }

  advance(): void {
    this.tick += 1;
  }

  async wait(): Promise<void> {
    if (this.opts.waitPerTickMs <= 0) return;
    await new Promise<void>((resolve) => setTimeout(resolve, this.opts.waitPerTickMs));
  }
}
