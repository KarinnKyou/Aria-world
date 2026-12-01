import { setCalendarStart } from "./dates";
setCalendarStart(new Date(2026, 10, 23));
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildArchivedDay, lettersOfDay, readArchive, readIndex, updateIndex, writeArchive } from "./archive";
import type { Letter } from "./letters";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "aria-archive-"));
}

function letter(overrides: Partial<Letter> & { id: string; direction: Letter["direction"] }): Letter {
  return {
    from: overrides.direction === "out" ? "Aria" : "Master",
    body: "text",
    writtenAt: overrides.direction === "out" ? 700 : null,
    deliveredAt: overrides.direction === "in" ? 700 : null,
    pickedUpAt: null,
    readAt: null,
    repliedAt: null,
    ...overrides,
  } as Letter;
}

test("archive write: file exists, content complete, same name overwrites", () => {
  const dir = tempDir();
  const day = buildArchivedDay({
    date: "2026-11-25",
    run: "check30",
    dayIndex: 0,
    partial: false,
    journal: [{ time: "07:23", minute: 443, text: "stood by the window", verb: "LOOK OUT" }],
    letters: { in: [], out: [] },
    tv: null,
  });
  writeArchive(dir, day);
  const read = readArchive(dir, "2026-11-25");
  assert.equal(read?.date, "2026-11-25");
  assert.equal(read?.journal.length, 1);
  assert.equal(read?.journal[0]!.verb, "LOOK OUT");

  writeArchive(dir, { ...day, generatedAt: "2026-11-25T23:00:00.000Z", partial: true });
  assert.equal(readArchive(dir, "2026-11-25")?.partial, true);
});

test("index: lists dates and entry counts, broken files are not counted", () => {
  const dir = tempDir();
  writeArchive(
    dir,
    buildArchivedDay({
      date: "2026-11-25",
      run: "r",
      dayIndex: 0,
      partial: false,
      journal: [{ time: "07:00", minute: 420, text: "cooked", verb: "COOK" }],
      letters: { in: [], out: [] },
    }),
  );
  writeFileSync(join(dir, "2026-11-26.json"), JSON.stringify({ date: "2026-11-26", journal: [], letters: { in: [], out: [] }, tv: { noon: {} }, partial: false }));
  writeFileSync(join(dir, "broken.json"), "{ not json");
  const index = updateIndex(dir);
  assert.deepEqual(index.days.map((entry) => entry.date), ["2026-11-25", "2026-11-26"]);
  assert.equal(index.days[0]!.journal, 1);
  assert.equal(index.days[1]!.tv, true);
  assert.equal(readIndex(dir).days.length, 2);
});

test("day without an archive: reads back as null, no crash", () => {
  const dir = tempDir();
  assert.equal(readArchive(dir, "2026-01-01"), null);
  assert.deepEqual(readIndex(dir).days, []);
});

test("picking the day's letters by time: incoming by deliveredAt, outgoing by writtenAt", () => {
  const letters: Letter[] = [
    letter({ id: "L01", direction: "in", deliveredAt: 570 }),
    letter({ id: "L02", direction: "out", writtenAt: 600 }),
    letter({ id: "L03", direction: "in", deliveredAt: 570 + 1440 }),
  ];
  const day = lettersOfDay(letters, 0, 1440);
  assert.deepEqual(day.in.map((entry) => entry.id), ["L01"]);
  assert.deepEqual(day.out.map((entry) => entry.id), ["L02"]);
  assert.equal(day.in[0]!.at, "09:30");
  assert.equal(day.out[0]!.at, "10:00");
});
