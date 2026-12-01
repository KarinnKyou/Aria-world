import assert from "node:assert/strict";
import { test } from "node:test";

import { allLiveSentences, inspectSentence, journalSentence, liveSentence, todaySentence } from "./phrase";

test("the two day boundaries read as woke up / went to sleep, with no place", () => {
  assert.equal(journalSentence("WOKE UP", "bed", []), "woke up");
  assert.equal(journalSentence("WENT TO SLEEP", "bed", []), "went to sleep");
});

test("live sentence: a single template layer, ending with a period", () => {
  assert.equal(liveSentence({ verb: "FISH", target: "pond" }), "Fishing at the pond.");
  assert.equal(liveSentence({ verb: "SLEEP", target: "bed" }), "Asleep in bed.");
  assert.equal(liveSentence({ verb: "SIT", target: "sofa" }), "Sitting on the sofa.");
  assert.equal(liveSentence({ goingTo: "pond" }), "Going to the pond.");
  assert.equal(liveSentence({ goingTo: "tv" }), "Going to the living room.");
  assert.equal(liveSentence({ goingTo: "bed" }), "Going to the bedroom.");
  assert.equal(liveSentence({ goingTo: "stove" }), "Going to the kitchen.");
  assert.equal(liveSentence({ verb: "UNKNOWN", target: "pond" }), null);
});

test("every possible live sentence passes: ^[A-Z].+\\.$, no middot / no pipe / no double space / no names", () => {
  const sentences = allLiveSentences();
  assert.ok(sentences.length >= 20, `only ${sentences.length} sentences`);
  for (const sentence of sentences) {
    const result = inspectSentence(sentence);
    assert.equal(result.ok, true, `${sentence} -> ${result.issues.join(", ")}`);
  }
});

test("the today line at the top: two short clauses, no middot", () => {
  const sentence = todaySentence(new Date(2026, 10, 24), "Overcast");
  assert.equal(sentence, "Tuesday, 24 November. Overcast.");
  assert.equal(sentence.includes("·"), false);
  assert.equal(sentence.split(".").filter((part) => part.trim().length > 0).length, 2);
});

test("three mail sentences: empty box / picked up / read / wrote / failed to write (never writes a letter that is not there)", () => {
  assert.equal(journalSentence("CHECK MAIL", "mailbox", ["nothing there"]), "checked the mailbox, nothing there");
  assert.equal(journalSentence("CHECK MAIL", "mailbox", ["picked up 2 letters"]), "checked the mailbox, picked up 2 letters");
  assert.equal(journalSentence("READ MAIL", "sofa", ["from Master"]), "read a letter from Master");
  assert.equal(
    journalSentence("WRITE LETTER", "desk", ["a reply for Master"]),
    "wrote a letter and left it in the mailbox",
  );
  assert.equal(
    journalSentence("WRITE LETTER", "desk", ["nothing was written"]),
    "sat at the low table but wrote nothing",
    "when no reply was written, do not say it was",
  );
  assert.equal(
    journalSentence("WRITE LETTER", "desk", ["sat down to write", "stopped early: something needed her first"]),
    "sat down to write, stopped early: something needed her first",
    "an interrupted attempt must not count as a written letter",
  );
});
