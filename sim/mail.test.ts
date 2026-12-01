import { setCalendarStart } from "./dates";
setCalendarStart(new Date(2026, 10, 23));
import { weekdayNameOfDay } from "./dates";
import assert from "node:assert/strict";
import { test } from "node:test";

import { CHECK_MAIL_SPEC, READ_MAIL_SPEC, WRITE_LETTER_SPEC, mailVerbs, implementedVerbs, specFor } from "./actions";
import { findNotificationIn } from "./banned";
import { composeDecideMessages } from "./decide";
import { INITIAL_NEEDS } from "./needs";
import { journalSentence } from "./phrase";
import { LETTER_BODY_LIMIT, composeWriteMessages, courierTick, lettersView, mailOptions, parseLetterPayload, pickFactsForLetter, recentDoings, startCourier, Mailbox } from "./mail";
import { nextDeliveryAfter, nextPickupAfter, scheduledPickup, awaitingReply, inHand } from "./letters";
import { WORLD } from "../src/world/world-data";

const at = (day: number, hh: number, mm = 0): number => day * 1440 + hh * 60 + mm;

test("mailbox: CHECK MAIL facts before and after pickup, an empty box still gets a line", () => {
  const box = new Mailbox();
  assert.deepEqual(box.take(at(0, 10)), []);
  assert.equal(journalSentence("CHECK MAIL", "mailbox", ["nothing there"]), "checked the mailbox, nothing there");

  box.queue("Master", "hallo", at(0, 7));
  box.deliver(at(0, 9, 30));
  const taken = box.take(at(0, 10));
  assert.equal(taken.length, 1);
  assert.equal(taken[0]!.pickedUpAt, at(0, 10));
  assert.equal(journalSentence("CHECK MAIL", "mailbox", ["picked up 1 letter"]), "checked the mailbox, picked up 1 letter");
});

test("she cannot reach an undelivered letter: nothing in the box before 09:30", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", at(0, 7));
  assert.deepEqual(box.take(at(0, 9, 20)), [], "checking at 09:20 finds no undelivered letter");
  box.deliver(at(0, 9, 30));
  assert.deepEqual(box.all[0]!.deliveredAt, at(0, 9, 30), "deliveredAt is 09:30 itself, not the tick instant");
  assert.equal(box.take(at(0, 9, 40)).length, 1, "at 09:40 it is in there");
});

test("delivery and pickup follow the game clock: written Saturday 23:30, skips Sunday, arrives Monday 09:30", () => {
  const written = at(5, 23, 30);
  const delivery = nextDeliveryAfter(written);
  assert.equal(delivery, at(7, 9, 30), "no delivery at all on Sunday (day 6)");
  const reply = scheduledPickup(at(5, 17));
  assert.equal(reply, at(7, 16, 30), "no pickup on Sunday either");
  assert.equal(nextPickupAfter(at(6, 8)), at(7, 16, 30), "the slot computed on Sunday morning is Monday");
});

test("pickup: stays in the outbox before 16:30, leaves her world after", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", at(0, 7));
  box.deliver(at(0, 9, 30));
  const taken = box.take(at(0, 10));
  const original = taken[0]!;
  box.read(at(0, 11));
  const reply = box.reply(original, at(0, 15), "a reply");
  assert.equal(scheduledPickup(at(0, 15)), at(0, 16, 30));
  assert.deepEqual(box.collect(at(0, 16)), [], "at 16:00 it is not time yet, the letter stays");
  assert.deepEqual(box.collect(at(0, 16, 30)).map((letter) => letter.id), [reply.id], "picked up at 16:30");
  assert.equal(reply.pickedUpAt, at(0, 16, 30));
});

test("read but unanswered: no deadline, WRITE LETTER is always allowed but only appears once read", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", at(0, 7));
  box.deliver(at(0, 9, 30));
  box.take(at(0, 10));
  assert.deepEqual(mailOptions(box).map((spec) => spec.verb), ["READ MAIL"]);
  box.read(at(0, 11));
  assert.deepEqual(mailOptions(box).map((spec) => spec.verb), ["WRITE LETTER"]);
  assert.equal(awaitingReply(box.all).length, 1);
  assert.equal(inHand(box.all).length, 0);
  assert.equal(journalSentence("READ MAIL", "sofa", ["from Master"]), "read a letter from Master");
});

test("once answered it is no longer an option: the reply goes out and leaves at 16:30", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", at(0, 7));
  box.deliver(at(0, 9, 30));
  const original = box.take(at(0, 10))[0]!;
  box.read(at(0, 11));
  const reply = box.reply(original, at(0, 12), "a reply");
  assert.equal(awaitingReply(box.all).length, 0, "an answered letter is no longer pending");
  assert.deepEqual(mailOptions(box).map((spec) => spec.verb), []);
  assert.equal(reply.direction, "out");
  assert.equal(reply.pickedUpAt, null, "16:30 has not come yet");
  assert.equal(journalSentence("WRITE LETTER", "desk", ["a reply for Master"]), "wrote a letter and left it in the mailbox");
});

test("the letter body appears only in the reply prompt, clipped to 400 characters", () => {
  const box = new Mailbox();
  const long = "a".repeat(LETTER_BODY_LIMIT) + "TAIL-THAT-MUST-BE-CUT";
  box.queue("Master", long, at(0, 7));
  const letter = box.all[0]!;
  const messages = composeWriteMessages(letter);
  const prompt = messages.map((message) => message.content).join("\n");
  assert.equal(prompt.includes("TAIL-THAT-MUST-BE-CUT"), false, "content past 400 characters never reaches the prompt");
  assert.equal(prompt.includes("a".repeat(20)), true, "the first 400 characters are there");
  const user = messages[1]!.content;
  assert.ok(user.length < LETTER_BODY_LIMIT + 300, `the prompt must not carry the whole letter (${user.length} chars)`);
});

test("the daily decision prompt has no letter body and no you have mail wording", () => {
  const box = new Mailbox();
  box.queue("Master", "SECRET-BODY-TEXT", at(0, 7));
  box.deliver(at(0, 9, 30));
  box.take(at(0, 10));
  box.read(at(0, 11));
  const options = mailOptions(box);
  const messages = composeDecideMessages({
    minuteOfDay: 780,
    world: WORLD,
    needs: { ...INITIAL_NEEDS },
    pos: { x: 8, y: 20 },
    recent: [],
    options,
  });
  const prompt = messages.map((message) => message.content).join("\n");
  assert.equal(prompt.includes("SECRET-BODY-TEXT"), false, "the body appears only in that one reply call");
  assert.deepEqual(findNotificationIn([prompt]), [], "no you have mail / new letter / unread");
  assert.equal(prompt.includes("WRITE LETTER"), true, "writing a reply is one of the offered options");
});

test("the three mail verbs stay out of ACTIONS: the skeleton assigns CHECK MAIL, mailbox state gives the other two", () => {
  const verbs = mailVerbs().sort();
  assert.deepEqual(verbs, ["CHECK MAIL", "READ MAIL", "WRITE LETTER"]);
  for (const verb of verbs) {
    assert.equal(implementedVerbs().includes(verb), false, `${verb} must not appear in ACTIONS`);
    assert.notEqual(specFor(verb, verb === "CHECK MAIL" ? "mailbox" : verb === "READ MAIL" ? "sofa" : "desk"), null);
  }
  assert.equal(specFor("CHECK MAIL", "mailbox"), CHECK_MAIL_SPEC);
  assert.equal(specFor("READ MAIL", "sofa"), READ_MAIL_SPEC);
  assert.equal(specFor("WRITE LETTER", "desk"), WRITE_LETTER_SPEC);
  assert.deepEqual(mailOptions(new Mailbox()), [], "an empty mailbox offers nothing");
});

test("delivery wired into tick: 09:29:50 no, 09:30 yes, deliveredAt records 09:30", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", at(0, 7));
  let state = startCourier(at(0, 6));
  assert.equal(state.nextDelivery, at(0, 9, 30));
  assert.equal(state.nextPickup, at(0, 16, 30));

  let run = courierTick(box, state, at(0, 9, 30) - 1 / 6);
  state = run.state;
  assert.deepEqual(run.delivered, [], "09:29:50 is not there yet");
  assert.equal(box.all[0]!.deliveredAt, null);

  run = courierTick(box, state, at(0, 9, 30));
  state = run.state;
  assert.deepEqual(run.delivered.map((letter) => letter.id), [box.all[0]!.id]);
  assert.equal(box.all[0]!.deliveredAt, at(0, 9, 30), "records 09:30, not the second the tick landed on");
  assert.equal(state.nextDelivery, at(1, 9, 30), "the next slot moves to tomorrow");
});

test("Sunday pause wired into tick: a letter posted Saturday 23:30 stays absent all Sunday, appears Monday 09:30", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", at(5, 23, 30));
  let state = startCourier(at(5, 23, 40));
  let onSunday = 0;
  for (let now = at(6, 0); now < at(7, 0); now += 1 / 6) {
    const run = courierTick(box, state, now);
    state = run.state;
    onSunday += run.delivered.length;
  }
  assert.equal(onSunday, 0, "no delivery at all on Sunday");
  assert.equal(box.all[0]!.deliveredAt, null, "the letter is not in the box after Sunday");
  const monday = courierTick(box, state, at(7, 9, 30));
  assert.equal(monday.delivered.length, 1);
  assert.equal(box.all[0]!.deliveredAt, at(7, 9, 30), "arrives Monday 09:30");
});

test("Sunday no-pickup wired into tick: a reply written Saturday 17:00 stays in the outbox all Sunday, leaves Monday 16:30", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", at(5, 7));
  box.deliver(at(5, 9, 30));
  const original = box.take(at(5, 10))[0]!;
  box.read(at(5, 11));
  const reply = box.reply(original, at(5, 17), "a reply");
  assert.equal(scheduledPickup(at(5, 17)), at(7, 16, 30), "no pickup on Sunday, it slips to Monday");

  let state = startCourier(at(5, 17));
  let onSunday = 0;
  for (let now = at(6, 0); now < at(7, 0); now += 1 / 6) {
    const run = courierTick(box, state, now);
    state = run.state;
    onSunday += run.collected.length;
  }
  assert.equal(onSunday, 0, "no pickup at all on Sunday");
  assert.equal(reply.pickedUpAt, null, "the letter stays in the outbox all Sunday");
  const monday = courierTick(box, state, at(7, 16, 30));
  assert.deepEqual(monday.collected.map((letter) => letter.id), [reply.id]);
  assert.equal(reply.pickedUpAt, at(7, 16, 30));
});

test("replies and the diary share one phrase level list: window / plan in a letter are ordinary prose", async () => {
  const { draftReply } = await import("./mail");
  const fake = {
    async chat() {
      return {
        text: "The frost was on the window this morning, and I thought of your row cover and the plan we made.",
        usage: { promptTokens: 120, completionTokens: 40 },
        timings: null,
        latencyMs: 5,
      };
    },
  } as unknown as import("./llm").LlamaClient;
  const box = new Mailbox();
  box.queue("Master", "hallo", at(0, 7));
  const original = box.all[0]!;
  const draft = await draftReply(fake, original, { maxTokens: 300, nowIso: () => "t" });
  assert.equal(draft.ok, true, "window / plan in prose must not be blocked");
  assert.equal(draft.text.includes("window"), true);
  assert.equal(draft.calls.at(-1)?.promptTokens, 120);
});

test("replies still block scaffolding phrases and do not notify her", async () => {
  const { draftReply } = await import("./mail");
  for (const bad of ["before the window ends", "as planned", "you have mail waiting"]) {
    const fake = {
      async chat() {
        return { text: bad, usage: { promptTokens: 100, completionTokens: 20 }, timings: null, latencyMs: 5 };
      },
    } as unknown as import("./llm").LlamaClient;
    const box = new Mailbox();
    box.queue("Master", "hallo", at(0, 7));
    const draft = await draftReply(fake, box.all[0]!, { maxTokens: 300, nowIso: () => "t" });
    assert.equal(draft.ok, false, `${bad} must not count as a letter`);
    assert.ok((draft.calls.at(-1)?.banned ?? []).length > 0, `${bad} should be recorded in calls.banned`);
  }
});

test("the reply prompt gives a few facts and says outright not to recite them", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", 400);
  const messages = composeWriteMessages(box.all[0]!, [
    "tended the garden",
    "fished at the pond and caught nothing",
    "read a letter from Master",
  ]);
  const system = messages[0]!.content;
  const user = messages[1]!.content;
  assert.ok(user.includes("A few things you have actually done lately:"), "a fact list must be there");
  assert.ok(user.includes("- tended the garden"));
  assert.ok(system.includes("must be in the list"), "still only things actually done");
  assert.ok(system.includes("Do not go through that list or repeat it back"), "no reciting the list");
  assert.ok(user.includes("do not list what you have done"), "the closing line repeats it");
});

test("fact picking: things related to what the letter mentions first, otherwise the latest few", () => {
  const facts = [
    "cooked at the stove",
    "washed up at the sink",
    "tended the garden",
    "fished at the pond and caught nothing",
    "sat on the sofa",
    "watched television",
  ];
  const gardenLetter = "The beans in the garden are doing well this year, and the row by the wall is full.";
  const gardenPicked = pickFactsForLetter(facts, gardenLetter, 2);
  assert.equal(gardenPicked.length, 2);
  assert.ok(gardenPicked.some((fact) => fact.includes("garden")), `the garden letter should get garden facts, got ${JSON.stringify(gardenPicked)}`);

  const unrelated = "I hope the winter passes quietly for you.";
  assert.deepEqual(pickFactsForLetter(facts, unrelated, 2), ["sat on the sofa", "watched television"], "without a match give the latest two");
  assert.deepEqual(pickFactsForLetter(facts, unrelated, 20), facts, "under the cap they are given as is");
});

test("off-list actions are extracted (not rejected): base verb + the original sentence", async () => {
  const { draftReply, findUnverifiableActions, scanClaims } = await import("./mail");
  const covered = findUnverifiableActions("I covered them with an old sheet last night.");
  assert.equal(covered.length, 1);
  assert.equal(covered[0]!.verb, "cover");
  assert.equal(covered[0]!.sentence, "I covered them with an old sheet last night.");

  const swept = findUnverifiableActions("I swept the chimney and fed the hens.").map((hit) => hit.verb).sort();
  assert.deepEqual(swept, ["feed", "sweep"]);

  assert.deepEqual(findUnverifiableActions("I tended the garden and fished at the pond."), []);
  assert.deepEqual(findUnverifiableActions("I read your letter and think about the beans."), []);
  assert.deepEqual(findUnverifiableActions("I read your letter and thought about the beans."), []);
  assert.deepEqual(scanClaims("I read your letter and thought about the beans.").soft.verbs, ["think"]);
  assert.deepEqual(findUnverifiableActions("I hope the frost keeps away."), []);
  assert.deepEqual(findUnverifiableActions("I keep the home warm and safe."), []);
  assert.deepEqual(findUnverifiableActions("I have been keeping the home warm."), []);
  assert.deepEqual(findUnverifiableActions("I kept it until it was needed.").map((hit) => hit.verb), ["keep"]);

  const fake = {
    async chat() {
      return {
        text: "I covered the beans with an old sheet last night, and thought of you.",
        usage: { promptTokens: 150, completionTokens: 30 },
        timings: null,
        latencyMs: 5,
      };
    },
  } as unknown as import("./llm").LlamaClient;
  const box = new Mailbox();
  box.queue("Master", "hallo", 400);
  const draft = await draftReply(fake, box.all[0]!, {
    maxTokens: 300,
    nowIso: () => "t",
    facts: ["tended the garden"],
  });
  assert.equal(draft.ok, true, "flagged but not rejected");
  assert.deepEqual(draft.unverifiable.map((hit) => hit.verb), ["cover"]);
  assert.deepEqual(draft.softClaims.verbs, ["think"]);
  assert.ok(draft.unverifiable[0]!.sentence.includes("old sheet"));
});

test("two tiers: physical work lands in unverifiable, senses and comings and goings in softClaims", async () => {
  const { scanClaims } = await import("./mail");
  const covered = scanClaims("I covered them with an old sheet last night.");
  assert.deepEqual(covered.unverifiable.map((hit) => hit.verb), ["cover"]);
  assert.equal(covered.soft.count, 0);
  const kept = scanClaims("I kept it until it was needed.");
  assert.deepEqual(kept.unverifiable.map((hit) => hit.verb), ["keep"]);
  const went = scanClaims("I went out to the pond and found your letter.");
  assert.deepEqual(went.unverifiable, []);
  assert.deepEqual(went.soft.verbs.sort(), ["find", "go"]);
  const clean = scanClaims("I found your name in the mailbox and smiled as I read your note about the beans.");
  assert.deepEqual(clean.unverifiable, []);
  assert.equal(clean.soft.count, 2);
});

test("facts fed to a reply are only things done: ledger rows, sleep and duplicates removed", () => {
  const lines = [
    "sat on the sofa, stopped early: something needed her first",
    "slept in bed, woke up",
    "fished at the pond and caught nothing",
    "fished at the pond and caught nothing",
    "checked the mailbox, picked up 1 letter",
    "sat at the low table but wrote nothing",
    "read a letter from Master",
  ];
  assert.deepEqual(recentDoings(lines), [
    "fished at the pond and caught nothing",
    "checked the mailbox, picked up 1 letter",
    "read a letter from Master",
  ]);
});

test("reply style: at most one own doing and at most one sequencer, otherwise it fails", async () => {
  const { checkReplyStyle } = await import("./mail");
  const bad = "After I washed up at the sink, I moved to the low table to eat, feeling a bit full from the meal. Before that, I had checked the mailbox and picked up the letter waiting for me. Reading your note brought a smile to my face while I sat there.";
  const badStyle = checkReplyStyle(bad);
  assert.equal(badStyle.ownDoingsMentions, 2, "washing + sitting: two everyday doings (taking and reading the letter do not count)");
  assert.deepEqual(badStyle.sequencers, ["after", "before that"], "two sequencers");
  assert.equal(badStyle.ok, false);

  const good = "Your beans sound like they did well this year. I hope the blue jar holds them through the winter. The frost came early here too, and I have been thinking about the row by the wall.";
  const goodStyle = checkReplyStyle(good);
  assert.equal(goodStyle.ownDoingsMentions, 0);
  assert.deepEqual(goodStyle.sequencers, []);
  assert.equal(goodStyle.ok, true);

  const oneDoing = "I fished at the pond this morning, and the water was still. Your beans sound like they did well this year. Write again when the frost comes.";
  assert.equal(checkReplyStyle(oneDoing).ok, true, "one thing done is allowed");

  const exchangeOnly = "I read your letter twice and it made me glad. The blue jar sounds like a good place for the beans. I checked the mailbox before the rain came.";
  assert.equal(checkReplyStyle(exchangeOnly).ownDoingsMentions, 0, "reading and taking the letter are the exchange itself, not everyday doings");
  assert.equal(checkReplyStyle(exchangeOnly).ok, true);
});

test("a failing reply is rewritten: the second passes and styleRetried=1", async () => {
  const { draftReply } = await import("./mail");
  const replies = [
    "After I washed up at the sink, I moved to the low table to eat. Before that, I had checked the mailbox and read your letter.",
    "Your beans sound like they did well this year. I hope the blue jar holds them through the winter. The frost came early here too.",
  ];
  let index = 0;
  const fake = {
    async chat() {
      const text = replies[Math.min(index, replies.length - 1)]!;
      index += 1;
      return { text, usage: { promptTokens: 200, completionTokens: 60 }, timings: null, latencyMs: 5 };
    },
  } as unknown as import("./llm").LlamaClient;
  const box = new Mailbox();
  box.queue("Master", "The beans did well this year.", 400);
  const draft = await draftReply(fake, box.all[0]!, { maxTokens: 300, nowIso: () => "t", facts: ["tended the garden"] });
  assert.equal(draft.ok, true);
  assert.equal(draft.styleRetried, 1, "rewritten once");
  assert.equal(draft.ownDoingsMentions, 0);
  assert.deepEqual(draft.sequencers, []);
  assert.equal(index, 2, "the model was called twice");
});

test("five failures: take the best one and record styleRetried=4", async () => {
  const { draftReply } = await import("./mail");
  const replies = [
    "After I washed up, I moved to the low table. Before that, I had checked the mailbox. Then I read your letter.",
    "After I fished, I cooked at the stove. Then I read your letter by the sofa.",
    "I fished in the morning, and later I cooked a meal. The pond was quiet.",
  ];
  let index = 0;
  const fake = {
    async chat() {
      const text = replies[Math.min(index, replies.length - 1)]!;
      index += 1;
      return { text, usage: { promptTokens: 200, completionTokens: 60 }, timings: null, latencyMs: 5 };
    },
  } as unknown as import("./llm").LlamaClient;
  const box = new Mailbox();
  box.queue("Master", "The beans did well this year.", 400);
  const draft = await draftReply(fake, box.all[0]!, { maxTokens: 300, nowIso: () => "t" });
  assert.equal(draft.ok, true);
  assert.equal(draft.styleRetried, 4);
  assert.equal(draft.ownDoingsMentions, 1, "picks the candidate with the fewest own doings");
  assert.equal(index, 5);
});

test("the reply prompt states the hard rules: at most one thing done, no sequencers", () => {
  const box = new Mailbox();
  box.queue("Master", "hallo", 400);
  const system = composeWriteMessages(box.all[0]!, ["tended the garden"])[0]!.content;
  assert.equal(system.includes("mention at most ONE thing you have done"), true);
  assert.equal(system.includes("Do not use the words after, before, then, later or afterward at all"), true);
});

test("GET /letters view: both directions, time, direction, read state, next delivery", () => {
  const box = new Mailbox();
  box.queue("Master", "hello again", at(0, 7));
  box.deliver(at(0, 9, 30));
  const original = box.take(at(0, 10))[0]!;
  box.read(at(0, 11));
  box.reply(original, at(0, 12), "hello to you");
  const view = lettersView(box, at(0, 13), nextDeliveryAfter(at(0, 13)));
  assert.equal(view.letters.length, 2);
  assert.deepEqual(view.letters.map((letter) => letter.direction), ["in", "out"]);
  assert.equal(view.letters[0]!.time, "09:30", "the incoming letter counts from its delivery time");
  assert.equal(view.letters[0]!.readAt, at(0, 11));
  assert.equal(view.letters[1]!.time, "12:00");
  assert.equal(view.nextDelivery.label, `${weekdayNameOfDay(1)}, 09:30`, "the next slot label must come from the same date math");
  assert.equal(view.now.weekday, weekdayNameOfDay(0), "now.weekday must equal the weekday of dateOfDay(0)");
});

test("POST /letters input: an empty signature defaults to Master, an empty body is rejected", () => {
  const ok = parseLetterPayload({ body: "  hello  " });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.body, "hello");
    assert.equal(ok.value.from, "Master");
  }
  assert.equal(parseLetterPayload({ body: "   " }).ok, false);
  assert.equal(parseLetterPayload({}).ok, false);
  assert.equal(parseLetterPayload(null).ok, false);
  const named = parseLetterPayload({ body: "hi", from: "  Master  " });
  assert.equal(named.ok && named.value.from, "Master");
});
