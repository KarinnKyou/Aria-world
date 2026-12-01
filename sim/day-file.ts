
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { JournalEntry } from "./journal";
import type { Letter } from "./letters";
import type { CourierState } from "./mail";

export const DAY_DIR = join("var", "day");

export interface MailboxesSnapshot {
  readonly letters: readonly Letter[];
  readonly nextId: number;
  readonly checkedDay: number | null;
}

export interface DayActivity {
  readonly verb: string;
  readonly target: string;
  readonly minutesLeft: number;
  readonly totalMinutes: number;
  readonly startMinute: number;
  readonly startStamp: string;
  readonly startDay: number;
}

export interface DayFile {
  readonly version: 1;
  readonly date: string;
  readonly dayClosed: boolean;
  readonly journal: readonly JournalEntry[];
  readonly liveRows: readonly { readonly time: string; readonly sentence: string }[];
  readonly letters: MailboxesSnapshot;
  readonly courier: CourierState;
  readonly needs: Readonly<Record<string, number>>;
  readonly pos: readonly [number, number];
  readonly activity: DayActivity | null;
  readonly lastDecisionMinute: number;
  readonly idleUntil: number;
  readonly pending: { readonly verb: string; readonly target: string; readonly why: string; readonly source: string } | null;
  readonly savedAt: string;
}

export function dayFilePath(date: string): string {
  return join(DAY_DIR, `${date}.json`);
}

export function readDayFile(date: string): DayFile | null {
  const file = dayFilePath(date);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as DayFile;
    if (parsed.version !== 1 || typeof parsed.date !== "string") return null;
    if (!Array.isArray(parsed.journal) || !Array.isArray(parsed.liveRows)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeDayFile(file: DayFile): string {
  mkdirSync(DAY_DIR, { recursive: true });
  const path = dayFilePath(file.date);
  writeFileSync(path, JSON.stringify(file, null, 2) + "\n", "utf8");
  return path;
}
