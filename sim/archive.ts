
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Letter } from "./letters";
import { loadTvDay, type TvDay } from "./tv";

export const ARCHIVE_DIR = join("var", "archive");
export const ARCHIVE_INDEX = "index.json";

export interface ArchiveLine {
  readonly time: string;
  readonly minute: number;
  readonly text: string;
  readonly verb: string;
}

export interface ArchiveLetter {
  readonly id: string;
  readonly from: string;
  readonly body: string;
  readonly at: string;
}

export interface ArchiveDay {
  readonly date: string;
  readonly generatedAt: string;
  readonly run: string;
  readonly dayIndex: number;
  readonly partial: boolean;
  readonly journal: readonly ArchiveLine[];
  readonly diary: string | null;
  readonly letters: { readonly in: readonly ArchiveLetter[]; readonly out: readonly ArchiveLetter[] };
  readonly tv: TvDay["slots"] | null;
}

export interface ArchiveIndexEntry {
  readonly date: string;
  readonly journal: number;
  readonly letters: number;
  readonly tv: boolean;
  readonly partial: boolean;
}

export interface ArchiveIndex {
  readonly generatedAt: string;
  readonly days: readonly ArchiveIndexEntry[];
}

function timeOf(minute: number): string {
  const total = ((minute % 1440) + 1440) % 1440;
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

export function lettersOfDay(
  letters: readonly Letter[],
  dayStart: number,
  dayEnd: number,
): { in: ArchiveLetter[]; out: ArchiveLetter[] } {
  const inDay = (minute: number | null | undefined): boolean =>
    typeof minute === "number" && minute >= dayStart && minute < dayEnd;
  const incoming = letters
    .filter((letter) => letter.direction === "in" && inDay(letter.deliveredAt))
    .map((letter) => ({ id: letter.id, from: letter.from, body: letter.body, at: timeOf(letter.deliveredAt!) }));
  const outgoing = letters
    .filter((letter) => letter.direction === "out" && inDay(letter.writtenAt))
    .map((letter) => ({ id: letter.id, from: letter.from, body: letter.body, at: timeOf(letter.writtenAt!) }));
  return { in: incoming, out: outgoing };
}

export interface BuildArchiveInput {
  readonly date: string;
  readonly run: string;
  readonly dayIndex: number;
  readonly partial: boolean;
  readonly journal: readonly ArchiveLine[];
  readonly diary?: string | null;
  readonly letters: { readonly in: readonly ArchiveLetter[]; readonly out: readonly ArchiveLetter[] };
  readonly tv?: TvDay["slots"] | null;
  readonly now?: Date;
}

export function buildArchivedDay(input: BuildArchiveInput): ArchiveDay {
  return {
    date: input.date,
    generatedAt: (input.now ?? new Date()).toISOString(),
    run: input.run,
    dayIndex: input.dayIndex,
    partial: input.partial,
    journal: input.journal,
    diary: input.diary ?? null,
    letters: input.letters,
    tv: input.tv ?? null,
  };
}

export function writeArchive(dir: string, day: ArchiveDay): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${day.date}.json`);
  writeFileSync(file, JSON.stringify(day, null, 2) + "\n", "utf8");
  updateIndex(dir, day.generatedAt);
  return file;
}

export function updateIndex(dir: string, generatedAt: string = new Date().toISOString()): ArchiveIndex {
  mkdirSync(dir, { recursive: true });
  const entries: ArchiveIndexEntry[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json") || name === ARCHIVE_INDEX) continue;
    try {
      const day = JSON.parse(readFileSync(join(dir, name), "utf8")) as ArchiveDay;
      if (typeof day.date !== "string") continue;
      entries.push({
        date: day.date,
        journal: Array.isArray(day.journal) ? day.journal.length : 0,
        letters: (day.letters?.in?.length ?? 0) + (day.letters?.out?.length ?? 0),
        tv: day.tv !== null && day.tv !== undefined,
        partial: day.partial === true,
      });
    } catch {
    }
  }
  entries.sort((left, right) => left.date.localeCompare(right.date));
  const index: ArchiveIndex = { generatedAt, days: entries };
  writeFileSync(join(dir, ARCHIVE_INDEX), JSON.stringify(index, null, 2) + "\n", "utf8");
  return index;
}

export function readIndex(dir: string = ARCHIVE_DIR): ArchiveIndex {
  const file = join(dir, ARCHIVE_INDEX);
  if (!existsSync(file)) return { generatedAt: new Date(0).toISOString(), days: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as ArchiveIndex;
    return Array.isArray(parsed.days) ? parsed : { generatedAt: parsed.generatedAt ?? "", days: [] };
  } catch {
    return { generatedAt: new Date(0).toISOString(), days: [] };
  }
}

export function readArchive(dir: string, date: string): ArchiveDay | null {
  const file = join(dir, `${date}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ArchiveDay;
  } catch {
    return null;
  }
}

export function tvOfDay(tvDir: string, date: string): TvDay["slots"] | null {
  return loadTvDay(tvDir, date)?.slots ?? null;
}
