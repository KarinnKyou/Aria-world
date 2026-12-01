import { setCalendarStart } from "./dates";
setCalendarStart(new Date(2026, 10, 23));
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildDigest,
  clipToTokens,
  composeMemoryBlock,
  DIARY_LIMIT_TOKENS,
  DISAGREE_NOTE,
  estimateTokens,
  firstSentence,
  gistOf,
  GIST_LIMIT,
  LEDGER_ACTIONS_SHOWN,
  MEMORY_BUDGET_TOKENS,
  renderLedgerLine,
  renderLedgerLineCompact,
  type Digest,
} from "./digest";
import type { JournalEntry } from "./journal";
import type { Letter } from "./letters";
import type { TvDay } from "./tv";

const DAY = 2;
const DAY_START = DAY * 1440;

function entry(overrides: Partial<JournalEntry> & { verb: string }): JournalEntry {
  return {
    t: "07:00:00",
    day: DAY,
    target: "stove",
    minutes: 25,
    planned_minutes: 25,
    facts: [],
    state_after: { hunger: 20 },
    ...overrides,
  };
}

function letter(overrides: Partial<Letter> & { id: string; direction: Letter["direction"] }): Letter {
  return {
    from: overrides.direction === "out" ? "Aria" : "Master",
    body: "The jar on your shelf is a good place for beans. I put the rest by the door.",
    writtenAt: overrides.direction === "out" ? DAY_START + 600 : null,
    deliveredAt: overrides.direction === "in" ? DAY_START + 570 : null,
    pickedUpAt: null,
    readAt: null,
    repliedAt: null,
    ...overrides,
  } as Letter;
}

const TV: TvDay = {
  date: "2026-11-25",
  generatedAt: "2026-11-25T03:19:50.552Z",
  slots: {
    morning: {
      text: "overcast clouds, eleven to sixteen degrees, sunrise at fifty-seven past six in the morning",
      source: "openweather",
    },
    noon: {
      text: "in 1901, Gustav Mahler's Symphony No. 4 premiered in Munich.",
      source: "wikimedia",
    },
    evening: {
      text:
        "The woman loosens the soil in her garden as the light softens around the hedges. " +
        "A neighbour rolls up the path in a wooden cart, stopping to share a basket of warm bread.",
      source: "serial",
    },
  },
};

test("ledger shape: actions counted per verb, odd outcomes only cover empty-handed and interrupted", () => {
  const digest = buildDigest({
    date: "2026-11-25",
    entries: [
      entry({ verb: "COOK", facts: ["cooked a meal"] }),
      entry({ verb: "COOK", facts: ["cooked a meal"] }),
      entry({ verb: "COOK", facts: ["cooked a meal", "stopped early: something needed her first"] }),
      entry({ verb: "FISH", target: "pond", facts: ["caught nothing"] }),
      entry({ verb: "FISH", target: "pond", facts: ["caught a fish"] }),
      entry({ verb: "WASH UP", target: "sink", facts: ["washed the dishes"] }),
    ],
    letters: [],
    tvDay: TV,
  });

  assert.equal(digest.date, "2026-11-25");
  assert.deepEqual(digest.actions, { COOK: 3, FISH: 2, "WASH UP": 1 });
  assert.deepEqual(digest.outcomes, ["cooked, stopped early", "fished and caught nothing"]);
  assert.deepEqual(Object.keys(digest).sort(), [
    "actions",
    "date",
    "letters",
    "outcomes",
    "tv",
    "unresolved",
  ]);
});

test("each broadcast clips to one sentence: No. 4 does not split, weather without a period counts whole, empty slots are absent", () => {
  const digest = buildDigest({ date: "2026-11-25", entries: [], letters: [], tvDay: TV });
  assert.equal(digest.tv.noon, "in 1901, Gustav Mahler's Symphony No. 4 premiered in Munich.");
  assert.equal(
    digest.tv.evening,
    "The woman loosens the soil in her garden as the light softens around the hedges.",
  );
  assert.equal(digest.tv.morning, TV.slots.morning!.text);

  const partial = buildDigest({
    date: "2026-11-25",
    entries: [],
    letters: [],
    tvDay: { ...TV, slots: { noon: TV.slots.noon!, evening: { text: "", source: "no-signal" } } },
  });
  assert.deepEqual(Object.keys(partial.tv), ["noon"]);

  assert.deepEqual(buildDigest({ date: "2026-11-25", entries: [], letters: [], tvDay: null }).tv, {});

  assert.equal(firstSentence("One. Two"), "One.");
  assert.equal(firstSentence("a plain sentence"), "a plain sentence");
});

test("gist: first sentence of the letter, clipped to 80 chars, a prefix of the body (no paraphrase)", () => {
  const longFirst = `${"the row by the wall did well this year and I dried what we did not eat ".repeat(2)}and it keeps`;
  const letters: Letter[] = [
    letter({ id: "L01", direction: "in", body: "The jar on your shelf is a good place for beans. Also this." }),
    letter({ id: "L02", direction: "in", body: longFirst, deliveredAt: DAY_START + 600 }),
    letter({ id: "L03", direction: "in", body: "from yesterday", deliveredAt: DAY_START - 1440 + 570 }),
  ];
  const digest = buildDigest({ date: "2026-11-25", entries: [], letters, tvDay: null });
  assert.deepEqual(
    digest.letters.in.map((item) => item.from),
    ["Master", "Master"],
  );
  assert.equal(digest.letters.in[0]!.gist, "The jar on your shelf is a good place for beans.");
  const clipped = digest.letters.in[1]!.gist;
  assert.equal(clipped.length, GIST_LIMIT);
  assert.equal(clipped.endsWith(" "), false, "no trailing space after clipping");
  assert.ok(longFirst.startsWith(clipped), "the gist must be a prefix of the body");
  assert.equal(gistOf(""), "");
});

test("read but unanswered: unanswered accumulates across days, unresolved is that plain sentence", () => {
  const letters: Letter[] = [
    letter({ id: "L01", direction: "in", readAt: DAY_START + 600, repliedAt: null }),
    letter({ id: "L02", direction: "in", readAt: DAY_START + 700, repliedAt: DAY_START + 800 }),
  ];
  const one = buildDigest({ date: "2026-11-25", entries: [], letters, tvDay: null });
  assert.equal(one.letters.unanswered, 1);
  assert.equal(one.letters.out, 0);
  assert.deepEqual(one.unresolved, ["read a letter and did not reply"]);

  const stale = letter({
    id: "L03",
    direction: "in",
    deliveredAt: DAY_START - 1440 + 570,
    readAt: DAY_START - 1440 + 600,
    repliedAt: null,
  });
  const two = buildDigest({ date: "2026-11-25", entries: [], letters: [...letters, stale], tvDay: null });
  assert.equal(two.letters.unanswered, 2);
  assert.deepEqual(two.unresolved, ["read 2 letters and did not reply"]);
  assert.equal(two.letters.in.length, 2);

  const allAnswered = buildDigest({
    date: "2026-11-25",
    entries: [],
    letters: letters.map((item) => (item.id === "L01" ? { ...item, repliedAt: DAY_START + 900 } : item)),
    tvDay: null,
  });
  assert.equal(allAnswered.letters.unanswered, 0);
  assert.deepEqual(allAnswered.unresolved, []);
});

test("empty day: no actions, no television, no letters, so the ledger is empty too (nothing invented)", () => {
  const digest = buildDigest({ date: "2026-11-25", entries: [], letters: [], tvDay: null });
  assert.deepEqual(digest.actions, {});
  assert.deepEqual(digest.outcomes, []);
  assert.deepEqual(digest.tv, {});
  assert.deepEqual(digest.letters, { in: [], out: 0, unanswered: 0 });
  assert.deepEqual(digest.unresolved, []);
  assert.equal(renderLedgerLine(digest), null, "a day with nothing happening writes no ledger line");
});

test("plain ledger line: actions, empty-handed parentheses, one broadcast, letters and whether answered", () => {
  const digest = buildDigest({
    date: "2026-11-24",
    entries: [
      entry({ verb: "COOK", day: 1 }),
      entry({ verb: "COOK", day: 1 }),
      entry({ verb: "COOK", day: 1 }),
      entry({ verb: "WASH UP", day: 1, target: "sink" }),
      entry({ verb: "WASH UP", day: 1, target: "sink" }),
      entry({ verb: "FISH", day: 1, target: "pond", facts: ["caught nothing"] }),
    ],
    letters: [
      letter({ id: "L01", direction: "in", deliveredAt: 1440 + 570, readAt: 1440 + 600, repliedAt: 1440 + 700 }),
      letter({ id: "L02", direction: "out", writtenAt: 1440 + 700, body: "a reply" }),
    ],
    tvDay: { ...TV, date: "2026-11-24" },
  });
  assert.equal(
    renderLedgerLine(digest),
    '- 24 November: cooked x3, washed up x2, fished x1 (caught nothing); ' +
      "the noon broadcast said: in 1901, Gustav Mahler's Symphony No. 4 premiered in Munich; " +
      'one letter from Master ("The jar on your shelf is a good place for beans.") — answered.',
  );
});

test("day boundaries (woke up / went to sleep) are not actions: not in actions, not in the ledger line", () => {
  const boundary = (verb: string): JournalEntry =>
    entry({ verb, target: "bed", minutes: 0, planned_minutes: 0, facts: [] });
  const digest = buildDigest({
    date: "2026-11-24",
    entries: [boundary("WOKE UP"), entry({ verb: "COOK", day: 1 }), boundary("WENT TO SLEEP")],
    letters: [],
    tvDay: null,
  });
  assert.deepEqual(Object.keys(digest.actions), ["COOK"], "only real actions are left");
  assert.equal(JSON.stringify(digest.actions).includes("WOKE"), false);
  assert.equal(JSON.stringify(digest.actions).includes("SLEEP"), false);
  const line = renderLedgerLineCompact(digest);
  assert.ok(line && !/woke up|went to sleep/i.test(line), `the ledger line must not show a boundary: ${line}`);
});

test("sleeping (SLEEP) no longer counts as an action: no slept in the ledger", () => {
  const digest = buildDigest({
    date: "2026-11-24",
    entries: [entry({ verb: "SLEEP", target: "bed", minutes: 480, planned_minutes: 480, facts: ["woke up"] })],
    letters: [],
    tvDay: null,
  });
  assert.deepEqual(digest.actions, {});
  assert.equal(renderLedgerLineCompact(digest), null, "an empty day writes no ledger line");
});

test("injected block: without a diary only the ledger appears, the note stays verbatim", () => {
  const digest = buildDigest({
    date: "2026-11-24",
    entries: [entry({ verb: "COOK", day: 1 })],
    letters: [],
    tvDay: null,
  });
  const block = composeMemoryBlock({ diary: null, digests: [digest] });
  assert.ok(block);
  assert.equal(block.includes("Your own diary from yesterday:"), false, "without a diary the whole block is absent");
  assert.equal(/\bno diary\b|\bno entry\b/i.test(block), false, "must not write you have no diary style sentences");
  assert.equal(block.includes("The last few days:"), true);
  assert.equal(block.includes("- 24 November: cooked x1."), true);
  assert.ok(block.endsWith(DISAGREE_NOTE), "the closing note must be verbatim");
});

test("injected block: with a diary the diary comes first and the ledger after; empty on both sides injects nothing", () => {
  const digest = buildDigest({
    date: "2026-11-24",
    entries: [entry({ verb: "COOK", day: 1 })],
    letters: [],
    tvDay: null,
  });
  const block = composeMemoryBlock({ diary: "I spent the day at the stove.", digests: [digest] });
  assert.ok(block);
  assert.equal(
    block,
    [
      "Your own diary from yesterday:",
      '"I spent the day at the stove."',
      "",
      "The last few days:",
      "- 24 November: cooked x1.",
      "",
      DISAGREE_NOTE,
    ].join("\n"),
  );

  assert.equal(composeMemoryBlock({ diary: null, digests: [] }), null);
  assert.equal(composeMemoryBlock({ diary: "   ", digests: [] }), null);
});

function fullDay(date: string): Digest {
  return buildDigest({
    date,
    entries: [
      entry({ verb: "COOK" }),
      entry({ verb: "EAT" }),
      entry({ verb: "EAT", target: "low-table" }),
      entry({ verb: "WASH UP", target: "sink" }),
      entry({ verb: "SIT", target: "sofa" }),
      entry({ verb: "SIT", target: "sofa" }),
      entry({ verb: "WATCH", target: "tv" }),
      entry({ verb: "TEND", target: "garden" }),
      entry({ verb: "FISH", target: "pond", facts: ["caught nothing"] }),
      entry({ verb: "BATHE", target: "bathtub" }),
    ],
    letters: [letter({ id: "L01", direction: "in", body: "The beans are drying in the blue jar." })],
    tvDay: { ...TV, date },
  });
}

test("the ledger line in the prompt: only the first few actions, broadcast and letter gist clipped; the ledger file is unchanged", () => {
  const digest = fullDay("2026-11-24");
  const full = renderLedgerLine(digest)!;
  const compact = renderLedgerLineCompact(digest)!;
  assert.ok(compact.length < full.length, `compact ${compact.length} should be shorter than full ${full.length}`);
  assert.ok(/\+\d+ more/.test(compact), `the omitted actions should be marked: ${compact}`);
  assert.ok(compact.includes("cooked x1"), compact);
  assert.equal(compact.includes("sunrise at fifty-seven"), false, "the broadcast is clipped, not moved whole");
  assert.equal(/[.…]$/.test(compact), true, `the line must end with a period or an ellipsis: ${compact.slice(-20)}`);
  assert.equal(digest.actions.COOK, 1);
  assert.ok(Object.keys(digest.actions).length > LEDGER_ACTIONS_SHOWN);
});

test("acceptance shape: a 550 char diary plus the last three days of ledger on one screen, block <= 400 tokens", () => {
  const diary = "I kept to the house and watched the light move across the floor. ".repeat(9).trim();
  assert.ok(diary.length >= 550, `the diary is ${diary.length} chars`);
  const block = composeMemoryBlock({
    diary,
    digests: [fullDay("2026-11-22"), fullDay("2026-11-23"), fullDay("2026-11-24")],
  });
  assert.ok(block);
  assert.ok(block.includes("Your own diary from yesterday:"), "the diary from yesterday");
  const days = block.split("\n").filter((line) => line.startsWith("- "));
  assert.equal(days.length, 3, `all three recent days are there: ${days.length}`);
  assert.ok(estimateTokens(block) <= MEMORY_BUDGET_TOKENS, `${estimateTokens(block)} > 400`);
  assert.ok(block.endsWith(DISAGREE_NOTE));
});

function longDay(date: string): Digest {
  return buildDigest({
    date,
    entries: [entry({ verb: "COOK" }), entry({ verb: "FISH", target: "pond", facts: ["caught nothing"] })],
    letters: [],
    tvDay: {
      date,
      generatedAt: "",
      slots: { noon: { text: `${"and then the broadcast went on about the year and the town ".repeat(4)}end`, source: "wikimedia" } },
    },
  });
}

test("budget: block <= 400 tokens, over budget trims 3 days -> 2 -> 1 (comment and constant live together)", () => {
  const digests = [longDay("2026-11-22"), longDay("2026-11-23"), longDay("2026-11-24")];
  const diary = "I kept to the house and watched the light move across the floor. ".repeat(25).trim();
  assert.ok(estimateTokens(diary) > DIARY_LIMIT_TOKENS);
  const block = composeMemoryBlock({ diary, digests });
  assert.ok(block);
  assert.ok(estimateTokens(block) <= MEMORY_BUDGET_TOKENS, `${estimateTokens(block)} > ${MEMORY_BUDGET_TOKENS}`);
  const days = block.split("\n").filter((line) => line.startsWith("- ")).length;
  assert.ok(days < 3, `one day should be dropped, got ${days} days`);
  assert.ok(days >= 1);

  const single = composeMemoryBlock({ diary, digests: digests.slice(0, 1) });
  assert.ok(single);
  assert.equal(single.split("\n").filter((line) => line.startsWith("- ")).length, 1);
});

test("diary clipped to 300 tokens; when even 1 day is over budget the diary keeps shrinking", () => {
  const longDiary = "The kettle sang and the room filled with the smell of bread. ".repeat(200);
  assert.ok(estimateTokens(longDiary) > DIARY_LIMIT_TOKENS);
  const digests = [longDay("2026-11-24")];
  const block = composeMemoryBlock({ diary: longDiary, digests });
  assert.ok(block);
  assert.ok(estimateTokens(block) <= MEMORY_BUDGET_TOKENS);
  const quoted = block.split("\n")[1]!;
  assert.ok(quoted.startsWith('"') && quoted.endsWith('"'));
  assert.ok(quoted.length <= Math.ceil(DIARY_LIMIT_TOKENS * 3.5) + 2, `the diary line is ${quoted.length} chars, over 300 tokens`);
  assert.ok(longDiary.startsWith(quoted.slice(1, -1)), "the clipped diary is still a prefix of the original");
  assert.equal(clipToTokens("abcdef", 0), "");
});

test("the memory block also passes the ban list: a banned diary is dropped and only the ledger remains", () => {
  const digest = buildDigest({
    date: "2026-11-24",
    entries: [entry({ verb: "COOK", day: 1 })],
    letters: [],
    tvDay: null,
  });
  const dirty = "I waited until the window closes and then went to bed.";
  const block = composeMemoryBlock({ diary: dirty, digests: [digest] });
  assert.ok(block);
  assert.equal(block.includes("Your own diary from yesterday:"), false);
  assert.ok(block.includes("The last few days:"));
});
