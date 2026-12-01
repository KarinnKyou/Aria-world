import assert from "node:assert/strict";
import { test } from "node:test";

import { WORLD } from "../src/world/world-data";
import { ACTIONS, availableActions, availableToday, seededMinutes, specFor } from "./actions";
import { findBannedIn, findBanned } from "./banned";
import { LlmUnavailable, type LlamaClient } from "./llm";
import { composeDecideMessages, decide, isRepeatedWhy, parseDecision, validateDecision } from "./decide";
import { DISAGREE_NOTE } from "./digest";
import { actualMinutesFrom } from "./state";
import { INITIAL_NEEDS, drift, hardNeed } from "./needs";
import type { JournalEntry } from "./journal";
import { nextTrigger } from "./triggers";

const specs = availableActions(INITIAL_NEEDS);
const context = {
  minuteOfDay: 420,
  world: WORLD,
  needs: { ...INITIAL_NEEDS },
  pos: { x: 8, y: 20 },
  recent: [] as JournalEntry[],
  options: specs,
};

test("parseDecision: bare JSON / fenced block / prose wrapping", () => {
  assert.deepEqual(parseDecision('{"verb":"COOK","target":"stove","why":"cook first"}'), {
    verb: "COOK",
    target: "stove",
    why: "cook first",
  });
  assert.equal(parseDecision("```json\n{\"verb\":\"eat\",\"target\":\"low-table\",\"why\":\"x\"}\n```")?.verb, "EAT");
  assert.equal(parseDecision("no json"), null);
  assert.equal(parseDecision('{"verb":"COOK"}'), null);
});

test("validateDecision: the verb must belong to the object and the action must be doable now", () => {
  const wrongVerb = validateDecision({ verb: "COOK", target: "bed", why: "" }, specs, WORLD);
  assert.equal(wrongVerb.ok, false);
  const notPossible = validateDecision({ verb: "EAT", target: "low-table", why: "" }, specs, WORLD);
  assert.equal(notPossible.ok, false, "cannot eat when no cooked meal exists");
  const ok = validateDecision({ verb: "COOK", target: "stove", why: "" }, specs, WORLD);
  assert.equal(ok.ok, true);
});

test("preconditions: no ingredients means no cooking, no cooked meal means no eating, no dirty dishes means no washing", () => {
  const empty = { ...INITIAL_NEEDS, food: 0, meals: 0, dirty: 0 };
  const verbs = availableActions(empty).map((spec) => spec.verb);
  assert.equal(verbs.includes("COOK"), false);
  assert.equal(verbs.includes("EAT"), false);
  assert.equal(verbs.includes("WASH UP"), false);
  const withMeal = availableActions({ ...INITIAL_NEEDS, meals: 1 }).map((spec) => spec.verb);
  assert.equal(withMeal.includes("EAT"), true);
  assert.equal(withMeal.includes("WASH UP"), false);
});

test("effects: eating clears hunger and leaves a dirty dish, washing clears the dirty dishes", () => {
  const before = { ...INITIAL_NEEDS, meals: 1, hunger: 70, dirty: 0 };
  const eat = specFor("EAT", "low-table")!;
  const afterEat = eat.effect(before, () => 0.5).needs;
  assert.equal(afterEat.hunger, 0);
  assert.equal(afterEat.meals, 0);
  assert.equal(afterEat.dirty, 1);

  const wash = specFor("WASH UP", "sink")!;
  const afterWash = wash.effect(afterEat, () => 0.5).needs;
  assert.equal(afterWash.dirty, 0);
  assert.ok(afterWash.hygiene > afterEat.hygiene);
});

test("effects: fishing is luck, the garden yields one ingredient every third tend", () => {
  const fish = specFor("FISH", "pond")!;
  assert.equal(fish.effect(INITIAL_NEEDS, () => 0.2).needs.fish, INITIAL_NEEDS.fish + 1);
  assert.equal(fish.effect(INITIAL_NEEDS, () => 0.9).needs.fish, INITIAL_NEEDS.fish);

  const tend = specFor("TEND", "garden")!;
  let needs = { ...INITIAL_NEEDS, growth: 0, food: 0 };
  needs = tend.effect(needs, () => 0.5).needs;
  assert.equal(needs.growth, 1);
  needs = tend.effect(needs, () => 0.5).needs;
  assert.equal(needs.growth, 2);
  needs = tend.effect(needs, () => 0.5).needs;
  assert.equal(needs.growth, 0);
  assert.equal(needs.food, 1);
});

test("duration: the same seed stays inside the card range and is not a flat 10 minutes", () => {
  let seed = 1;
  const rng = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const fish = specFor("FISH", "pond")!;
  const samples = new Set<number>();
  for (let i = 0; i < 60; i += 1) {
    const minutes = seededMinutes(fish, rng);
    assert.ok(minutes >= 45 && minutes <= 90, `fish minutes ${minutes} out of range`);
    samples.add(minutes);
  }
  assert.ok(samples.size > 5, "fishing duration should vary");
  assert.equal(seededMinutes(specFor("COOK", "stove")!, rng), 25);
});

test("drift: hunger +8 per hour, awake energy -5, asleep energy +14", () => {
  const start = { ...INITIAL_NEEDS };
  const awake = drift(start, 1, false);
  assert.equal(awake.hunger, start.hunger + 8);
  assert.equal(awake.energy, start.energy - 5);
  assert.equal(awake.hygiene, start.hygiene - 4);
  const asleep = drift(start, 1, true);
  assert.equal(asleep.energy, Math.min(100, start.energy + 14));
});

test("hard needs thresholds: hungry at 80, tired at 15, dirty at 20", () => {
  assert.equal(hardNeed({ ...INITIAL_NEEDS, hunger: 80 }), "very hungry");
  assert.equal(hardNeed({ ...INITIAL_NEEDS, energy: 15 }), "exhausted");
  assert.equal(hardNeed({ ...INITIAL_NEEDS, hygiene: 20 }), "uncomfortably dirty");
  assert.equal(hardNeed(INITIAL_NEEDS), null);
});

test("triggers: only finished / hard need / night / fallback", () => {
  const base = {
    needs: { ...INITIAL_NEEDS },
    hasActivity: false,
    hasMove: false,
    hasPending: false,
    currentVerb: null,
    minuteOfDay: 600,
    lastDecisionMinute: 590,
    lastHardNeed: null as string | null,
  };
  assert.equal(nextTrigger(base).trigger, "idle");
  const busy = nextTrigger({ ...base, hasActivity: true, currentVerb: "FISH" });
  assert.equal(busy.trigger, null, "no reroll while she is busy");
  const hungry = nextTrigger({ ...base, needs: { ...INITIAL_NEEDS, hunger: 85 } });
  assert.equal(hungry.trigger, "need:very hungry");
  const night = nextTrigger({ ...base, minuteOfDay: 1390 });
  assert.equal(night.trigger, "night");
  const stale = nextTrigger({ ...base, lastDecisionMinute: 400 });
  assert.equal(stale.trigger, "stale");
});

test("bans are phrase level: window and plan are fine prose, closing the window / according to plan are scaffolding", () => {
  assert.deepEqual(findBanned("before the window ends"), ["window"]);
  assert.deepEqual(findBanned("the window closes soon"), ["window"]);
  assert.deepEqual(findBanned("as the window suggests"), ["window"]);
  assert.deepEqual(findBanned("as planned"), ["plan"]);
  assert.deepEqual(findBanned("I looked out of the window"), [], "window is not a banned word");
  assert.deepEqual(findBanned("I plan to mend the gate"), [], "plan is not a banned word");
  assert.deepEqual(findBanned("a plain morning"), []);
  assert.deepEqual(findBanned("the model chose it"), ["model"]);
  assert.deepEqual(findBannedIn(["nothing here"]), []);
});

test("the prompt itself has no banned words and lists every candidate", () => {
  const messages = composeDecideMessages(context);
  assert.deepEqual(findBannedIn(messages.map((message) => message.content)), []);
  const user = messages[1]!.content;
  for (const spec of specs) assert.ok(user.includes(spec.verb), `missing ${spec.verb}`);
});

test("the memory block sits before today; without memory the whole block is absent", () => {
  const memory = [
    "Your own diary from yesterday:",
    '"I spent the day at the stove."',
    "",
    "The last few days:",
    "- 24 November: cooked x3, washed up x2.",
    "",
    DISAGREE_NOTE,
  ].join("\n");
  const withMemory = composeDecideMessages({ ...context, memory });
  const user = withMemory[1]!.content;
  assert.ok(user.startsWith(memory), "the memory block comes first");
  assert.ok(user.indexOf(memory) < user.indexOf("It is"), "memory precedes the this moment sentence");
  assert.ok(user.includes("You could:"), "the candidates are still there");
  assert.ok(user.endsWith('"why":"<one short sentence>"}'), "it still ends with the JSON requirement");

  assert.equal(composeDecideMessages(context)[1]!.content.includes("Your own diary"), false);
  const blank = composeDecideMessages({ ...context, memory: "   " });
  assert.equal(blank[1]!.content.includes("Your own diary"), false, "blank counts as none, do not write you have no diary");
});

function fakeLlm(replies: string[]): { client: LlamaClient; calls: number } {
  let index = 0;
  const state = { calls: 0 };
  const client = {
    async chat() {
      state.calls += 1;
      const text = replies[Math.min(index, replies.length - 1)] ?? "";
      index += 1;
      return { text, usage: { promptTokens: 10, completionTokens: 5 }, timings: null, latencyMs: 1 };
    },
  } as unknown as LlamaClient;
  return { client, get calls() { return state.calls; } } as { client: LlamaClient; calls: number };
}

test("decision: an invalid first try is retried, a passing retry is used", async () => {
  const fake = fakeLlm(['{"verb":"FLY","target":"stove","why":"x"}', '{"verb":"COOK","target":"stove","why":"cook first"}']);
  const outcome = await decide(fake.client, context, { nowIso: () => "t", maxTokens: 64 });
  assert.equal(outcome.task.source, "model");
  assert.equal(outcome.task.verb, "COOK");
  assert.equal(outcome.attempts, 2);
});

test("decision: banned words are rejected, two failures fall back", async () => {
  const fake = fakeLlm([
    '{"verb":"COOK","target":"stove","why":"before the window ends"}',
    '{"verb":"COOK","target":"stove","why":"as planned"}',
  ]);
  const outcome = await decide(fake.client, context, { nowIso: () => "t", maxTokens: 64 });
  assert.equal(outcome.task.source, "fallback");
  assert.equal(outcome.calls.filter((call) => (call.banned ?? []).length > 0).length, 3);
  assert.equal(outcome.rejected.length, 3);
});

test("decision: endpoint unavailable -> degraded, no retry", async () => {
  const throwing = {
    async chat() {
      throw new LlmUnavailable("connect ECONNREFUSED");
    },
  } as unknown as LlamaClient;
  const outcome = await decide(throwing, context, { nowIso: () => "t", maxTokens: 64 });
  assert.equal(outcome.degraded, true);
  assert.equal(outcome.calls.length, 1);
  assert.equal(outcome.task.source, "fallback");
});

test("mail verbs stay out of ACTIONS: the skeleton assigns CHECK MAIL, mailbox state gives READ/WRITE", async () => {
  const { mailVerbs, implementedVerbs } = await import("./actions");
  for (const verb of mailVerbs()) {
    assert.equal(implementedVerbs().includes(verb), false, `${verb} must not appear in ACTIONS`);
    assert.equal(
      availableActions(INITIAL_NEEDS).some((spec) => spec.verb === verb),
      false,
      `${verb} must not be generated by needs`,
    );
  }
});

test("the action table covers 9 verbs and PASS is instant", () => {
  const verbs = ACTIONS.map((spec) => spec.verb).sort();
  assert.deepEqual(verbs, ["BATHE", "COOK", "EAT", "FISH", "SIT", "SLEEP", "TEND", "WASH UP", "WATCH"]);
  const pass = specFor("PASS", "door")!;
  assert.deepEqual([...pass.minutes], [0, 0]);
});


test("minutes records actual time: interrupted counts as actual, not as planned", () => {
  assert.equal(actualMinutesFrom(600, 603.5), 4);
  assert.equal(actualMinutesFrom(600, 625), 25);
  assert.equal(actualMinutesFrom(600, 600), 0);
});

test("SIT at most 4 times a day, then it drops out of the candidates", () => {
  const needs = { ...INITIAL_NEEDS, energy: 40 };
  const available = availableToday(needs, { SIT: 0 }).map((spec) => spec.verb);
  assert.equal(available.includes("SIT"), true);
  const capped = availableToday(needs, { SIT: 4 }).map((spec) => spec.verb);
  assert.equal(capped.includes("SIT"), false);
});

test("why dedupe: an identical reason is rejected, one changed sentence passes", () => {
  assert.equal(isRepeatedWhy("I need to rest my legs.", ["i need to rest my legs"]), true);
  assert.equal(isRepeatedWhy("I need to rest my legs.", ["the garden is dry"]), false);
});
