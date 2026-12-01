
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export interface JournalEntry {
  readonly t: string;
  readonly day?: number;
  readonly verb: string;
  readonly target: string;
  readonly minutes: number;
  readonly planned_minutes: number;
  readonly facts: readonly string[];
  readonly state_after: Readonly<Record<string, number>>;
}

export const BOUNDARY_WAKE = "WOKE UP";
export const BOUNDARY_SLEEP = "WENT TO SLEEP";
export const BOUNDARY_VERBS: readonly string[] = [BOUNDARY_WAKE, BOUNDARY_SLEEP];

export function isBoundaryVerb(verb: string): boolean {
  return BOUNDARY_VERBS.includes(verb);
}

export class Journal {
  constructor(private readonly file: string) {
    mkdirSync(dirname(file), { recursive: true });
  }

  append(entry: JournalEntry): void {
    appendFileSync(this.file, JSON.stringify(entry) + "\n", "utf8");
  }

  static read(file: string): JournalEntry[] {
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as JournalEntry);
  }
}

export function sample<T>(items: readonly T[], limit: number): T[] {
  if (limit <= 0 || items.length <= limit) return [...items];
  if (limit === 1) return [items[0]!];
  const step = (items.length - 1) / (limit - 1);
  return Array.from({ length: limit }, (_, i) => items[Math.round(i * step)]!);
}
