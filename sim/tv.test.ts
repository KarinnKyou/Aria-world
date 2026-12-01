import { setCalendarStart } from "./dates";
setCalendarStart(new Date(2026, 10, 23));
import assert from "node:assert/strict";
import { test } from "node:test";

import { composeDecideMessages } from "./decide";
import { recentDoings } from "./mail";
import { INITIAL_NEEDS } from "./needs";
import { journalSentence } from "./phrase";
import { WORLD } from "../src/world/world-data";
import {
  assertBroadcastClean,
  broadcastFact,
  broadcastPromptLine,
  clip,
  clockWords,
  composeSerialMessages,
  currentSlot,
  entryFor,
  filterNews,
  findForbiddenNames,
  formatNews,
  formatWeather,
  numberWord,
  rankNews,
  serialSeed,
  TV_SLOTS,
  type TvDay,
} from "./tv";

test("slots: nothing on air before 07:00, then each slot switches at its start time", () => {
  assert.equal(currentSlot(6 * 60 + 59), null);
  assert.equal(currentSlot(7 * 60)?.id, "morning");
  assert.equal(currentSlot(11 * 60 + 59)?.id, "morning");
  assert.equal(currentSlot(12 * 60)?.id, "noon");
  assert.equal(currentSlot(18 * 60 + 59)?.id, "noon");
  assert.equal(currentSlot(19 * 60)?.id, "evening");
  assert.equal(currentSlot(23 * 60 + 30)?.id, "evening");
});

test("weather broadcast: temperature and sunrise/sunset in words, no digits (they read like coordinates)", () => {
  const text = formatWeather({ sky: "Cloudy", minC: 6, maxC: 14, sunrise: 7 * 60 + 7, sunset: 16 * 60 + 52 });
  assert.equal(text.startsWith("cloudy, six to fourteen degrees"), true, text);
  assert.equal(text.includes("sunrise at seven past seven"), true, text);
  assert.equal(/[0-9]/.test(text), false, "no digits in the broadcast");
  assert.equal(formatWeather(null), "there is no signal today");
  assert.equal(numberWord(42), "forty-two");
  assert.equal(clockWords(6 * 60 + 30), "half past six in the morning");
});

test("place bans: cities, country names and coordinates are all blocked, the weather text stays clean", () => {
  assert.deepEqual(findForbiddenNames("cloudy, six to fourteen degrees"), []);
  assert.deepEqual(findForbiddenNames("in Shanghai it rained", { names: ["Shanghai", "上海"] }), ["Shanghai"]);
  assert.deepEqual(findForbiddenNames("上海 今天多云", { names: ["Shanghai", "上海"] }), ["上海"]);
  assert.ok(findForbiddenNames("made in China").includes("china"));
  assert.ok(findForbiddenNames("中国 制造").includes("中国"));
  assert.ok(findForbiddenNames("31.23, 121.47").includes("coordinates"), "coordinate shapes must be blocked");
  assert.ok(findForbiddenNames("latitude 31 north").includes("lat/lon"));

  const clean: TvDay = {
    date: "2026-11-25",
    generatedAt: "t",
    slots: {
      morning: { text: "cloudy, six to fourteen degrees", source: "openweather" },
      noon: { text: "in 1859, a big clock was finished", source: "wikimedia" },
      evening: { text: "the woman closed the gate", source: "serial" },
    },
  };
  assert.deepEqual(assertBroadcastClean(clean), []);
  const dirty: TvDay = { ...clean, slots: { ...clean.slots, morning: { text: "cloudy in Shanghai", source: "openweather" } } };
  assert.equal(assertBroadcastClean(dirty, { names: ["Shanghai"] }).length, 1);
});

test("filter: war casualty items are blocked with the hit word recorded, science items stay", () => {
  const items = [
    { year: 1941, text: "A battle began and many soldiers were killed.", title: "Battle" },
    { year: 1901, text: "Gustav Mahler's Symphony No. 4 premiered in Munich.", title: "Symphony" },
    { year: 1969, text: "The first message was sent over the network." },
  ];
  const { kept, dropped } = filterNews(items);
  assert.equal(kept.length, 2);
  assert.equal(dropped.length, 1);
  assert.deepEqual(dropped[0]!.hits.sort(), ["battle", "killed", "soldiers"]);
  const ranked = rankNews(kept);
  assert.equal(ranked[0]!.title, "Symphony", "the science/arts item ranks first");
  assert.equal(formatNews(kept[1]!), "in 1969, The first message was sent over the network.");
  assert.equal(formatNews(null), "there is no signal today");
});

test("serial story: same day same seed, continues the previous episode, 200-300 long", () => {
  assert.equal(serialSeed("2026-11-25"), serialSeed("2026-11-25"));
  assert.notEqual(serialSeed("2026-11-25"), serialSeed("2026-11-26"));
  const first = composeSerialMessages(1, null);
  assert.equal(first.user.includes("episode 1"), true);
  assert.equal(first.system.includes("200 to 300"), true);
  const previous = { date: "2026-11-24", episode: 1, title: "episode 1", body: "The woman opened the gate.", seed: 1, previous: "" };
  const second = composeSerialMessages(2, previous);
  assert.equal(second.user.includes("The woman opened the gate."), true, "the previous episode must be carried in");
  assert.equal(second.user.includes("episode 2"), true);
});

test("the television row: always carries a source marker and never enters her fact list", () => {
  const noon = TV_SLOTS.find((slot) => slot.id === "noon")!;
  const entry = { text: "in 1901, a symphony premiered in a hall by the river.", source: "wikimedia" };
  const fact = broadcastFact(noon, entry);
  assert.equal(fact.startsWith("the noon broadcast said: "), true);
  assert.equal(
    journalSentence("WATCH", "tv", ["watched television", fact]),
    "watched television, the noon broadcast said: in 1901, a symphony premiered in a hall by the river.",
  );
  assert.equal(broadcastFact(noon, null), "the noon broadcast had nothing on");
  assert.equal(journalSentence("WATCH", "tv", ["nothing was on"]), "watched television, nothing was on");

  const lines = ["watched television, the evening broadcast said: the woman loosened the soil", "tended the garden"];
  const doings = recentDoings(lines);
  assert.deepEqual(doings, ["watched television", "tended the garden"], "broadcast content is stripped");
  assert.equal(doings.some((line) => line.includes("loosened")), false, "things from the television must not mix into her facts");
});

test("in the prompt the television is its own block with a source; absent when there is none", () => {
  const base = {
    minuteOfDay: 780,
    world: WORLD,
    needs: { ...INITIAL_NEEDS },
    pos: { x: 8, y: 20 },
    recent: [],
    options: [] as [],
  };
  const without = composeDecideMessages({ ...base });
  assert.equal(without[1]!.content.includes("television"), false);
  const withTv = composeDecideMessages({
    ...base,
    options: [],
    television: ["the noon broadcast said: in 1901, a symphony premiered."],
  });
  const text = withTv[1]!.content;
  assert.equal(text.includes("From the television today (these are not things you did):"), true);
  assert.equal(text.includes("- the noon broadcast said: in 1901, a symphony premiered."), true);
  assert.equal(withTv[0]!.content.includes("What the television says is not your own memory"), true);
});

test("long text clipping: short in the journal, long in the prompt", () => {
  const long = "a".repeat(500);
  assert.equal(clip(long, 200).length, 200);
  assert.equal(clip(long, 200).endsWith("…"), true);
  assert.equal(clip("short", 200), "short");
  const noon = TV_SLOTS.find((slot) => slot.id === "noon")!;
  assert.ok(broadcastFact(noon, { text: long, source: "s" }).length < 260);
  assert.ok(broadcastPromptLine(noon, { text: long, source: "s" }).length > 200);
});

test("the slate is local only: no file for today means no content", () => {
  const day: TvDay = { date: "2026-11-25", generatedAt: "t", slots: { noon: { text: "in 1901, a symphony.", source: "wikimedia" } } };
  const noon = TV_SLOTS.find((slot) => slot.id === "noon")!;
  const morning = TV_SLOTS.find((slot) => slot.id === "morning")!;
  assert.equal(entryFor(day, noon)?.source, "wikimedia");
  assert.equal(entryFor(day, morning), null, "this slot has no content today");
  assert.equal(entryFor(null, noon), null, "no file");
});
