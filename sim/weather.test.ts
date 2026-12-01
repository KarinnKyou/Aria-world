
import assert from "node:assert/strict";
import { test } from "node:test";

import { bandOf, headerWeatherLabel, weatherAt, weatherLabel } from "./weather";

const MIDDAY_LABELS = new Set(["Bright", "Warm"]);
const EVENING_LABELS = new Set(["Dusk", "Cool"]);
const AFTERNOON_LABELS = new Set(["Warm", "Cloud", "Still"]);

const SEEDS = [1, 2, 5, 11, 42];

test("overhead weather: 13:00 draws from band 660-840, 18:30 from band 1080-1260, the two words differ", () => {
  for (const seed of SEEDS) {
    const noon = headerWeatherLabel(13 * 60, seed);
    const dusk = headerWeatherLabel(18 * 60 + 30, seed);
    assert.equal(bandOf(13 * 60), 3, "13:00 should fall in band 660-840");
    assert.equal(bandOf(18 * 60 + 30), 5, "18:30 should fall in band 1080-1260");
    assert.ok(MIDDAY_LABELS.has(noon), `seed=${seed}: the 13:00 overhead is "${noon}", not in ${[...MIDDAY_LABELS]}`);
    assert.ok(EVENING_LABELS.has(dusk), `seed=${seed}: the 18:30 overhead is "${dusk}", not in ${[...EVENING_LABELS]}`);
    assert.notEqual(noon, dusk, `seed=${seed}: the two slots must not share a weather word`);
  }
});

test("overhead weather: one process crossing the band edge (17:59 -> 18:01) switches words", () => {
  for (const seed of SEEDS) {
    const before = headerWeatherLabel(17 * 60 + 59, seed);
    const after = headerWeatherLabel(18 * 60 + 1, seed);
    assert.equal(bandOf(17 * 60 + 59), 4, "17:59 should fall in band 840-1080");
    assert.equal(bandOf(18 * 60 + 1), 5, "18:01 should fall in band 1080-1260");
    assert.ok(AFTERNOON_LABELS.has(before), `seed=${seed}: the 17:59 overhead is "${before}"`);
    assert.ok(EVENING_LABELS.has(after), `seed=${seed}: the 18:01 overhead is "${after}"`);
    assert.notEqual(before, after, `seed=${seed}: crossing 18:00 should change the word`);
  }
});

test("overhead weather: starting yesterday evening (the 18:40 Dusk) does not stick to today 13:05", () => {
  for (const seed of SEEDS) {
    const firstSeen = weatherLabel(weatherAt(18 * 60 + 40, seed));
    const now = headerWeatherLabel(24 * 60 + 13 * 60 + 5, seed);
    assert.ok(EVENING_LABELS.has(firstSeen), `seed=${seed}: the 18:40 band should belong to the evening labels`);
    assert.ok(MIDDAY_LABELS.has(now), `seed=${seed}: the next day 13:05 overhead is "${now}"`);
    assert.notEqual(now, firstSeen, `seed=${seed}: the overhead must not stay on yesterday evening band`);
  }
});

test("overhead weather: no wraparound across days (the same instant on day 0 and day 2 agree)", () => {
  for (const seed of SEEDS) {
    assert.equal(
      headerWeatherLabel(13 * 60, seed),
      headerWeatherLabel(2 * 1440 + 13 * 60, seed),
      `seed=${seed}: the same instant on different days should agree`,
    );
  }
});
