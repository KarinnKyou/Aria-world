#!/usr/bin/env node

import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

function withScheme(value) {
  return /^[a-z]+:\/\//i.test(value) ? value : `http://${value}`;
}

function detectProxy() {
  const fromEnv = process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY;
  if (fromEnv) return withScheme(fromEnv);
  if (process.platform !== "win32") return null;
  try {
    const out = spawnSync(
      "reg",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings", "/v", "ProxyServer"],
      { encoding: "utf8" },
    ).stdout;
    const match = out?.match(/ProxyServer\s+REG_SZ\s+(\S+)/);
    if (!match) return null;
    const value = match[1];
    const https = value.match(/https=([^;]+)/);
    if (https) return withScheme(https[1]);
    const http = value.match(/http=([^;]+)/);
    if (http) return withScheme(http[1]);
    return withScheme(value);
  } catch {
    return null;
  }
}

const proxy = detectProxy();
if (proxy && !process.env.NODE_USE_ENV_PROXY) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: proxy, HTTP_PROXY: proxy },
  });
  process.exit(result.status ?? 1);
}

const require = createRequire(import.meta.url);
const tv = require("../var/sim-build/sim/tv.js");
const { LlamaClient } = require("../var/sim-build/sim/llm.js");
const { findBannedIn } = require("../var/sim-build/sim/banned.js");

const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : null;
};
const has = (name) => args.includes(`--${name}`);

function localDate() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const date = argValue("date") ?? localDate();
const [year, month, day] = date.split("-").map(Number);

function readKeys() {
  const file = existsSync("var/keys.json") ? JSON.parse(readFileSync("var/keys.json", "utf8")) : {};
  const openweather = file.openweather ?? {};
  return {
    key: process.env.ARIA_OPENWEATHER_KEY ?? openweather.key ?? "",
    lat: Number(process.env.ARIA_LAT ?? openweather.lat ?? NaN),
    lon: Number(process.env.ARIA_LON ?? openweather.lon ?? NaN),
    names: [openweather.city, openweather.city_zh, process.env.ARIA_CITY, process.env.ARIA_CITY_ZH].filter(
      (name) => typeof name === "string" && name.trim().length > 0,
    ),
  };
}

const keys = readKeys();
const redact = (text) => (keys.key ? String(text).split(keys.key).join("***") : String(text));

async function getJson(url, label) {
  const response = await fetch(url, { headers: { "user-agent": "aria-world/0.1 (local homestead sim)" } });
  if (!response.ok) throw new Error(`${label} -> ${response.status}`);
  return response.json();
}

async function fetchWeather() {
  if (!keys.key) return { entry: { text: "there is no signal today", source: "no-signal" }, reading: null };
  if (!Number.isFinite(keys.lat) || !Number.isFinite(keys.lon)) {
    throw new Error("openweather key is set but lat/lon are missing");
  }
  const url =
    `https://api.openweathermap.org/data/2.5/forecast?lat=${keys.lat}&lon=${keys.lon}` +
    `&units=metric&cnt=8&appid=${keys.key}`;
  const payload = await getJson(url, "openweather forecast");
  const slots = Array.isArray(payload.list) ? payload.list.slice(0, 8) : [];
  if (slots.length === 0) throw new Error("openweather returned no slots");
  const temps = slots.flatMap((slot) => [slot.main?.temp_min, slot.main?.temp_max]).filter((value) => typeof value === "number");
  const minC = Math.min(...temps);
  const maxC = Math.max(...temps);
  const sky = String(slots[0]?.weather?.[0]?.description ?? "overcast").trim();
  const timezone = Number(payload.city?.timezone ?? 0);
  const sunriseUnix = Number(payload.city?.sunrise ?? 0);
  const sunsetUnix = Number(payload.city?.sunset ?? 0);
  const minutesOf = (unix) => Math.round((((unix + timezone) % 86400) + 86400) % 86400 / 60);
  const reading = { sky, minC, maxC, sunrise: minutesOf(sunriseUnix), sunset: minutesOf(sunsetUnix) };
  return { entry: { text: tv.formatWeather(reading), source: "openweather" }, reading };
}

async function fetchNews() {
  const pad = (n) => String(n).padStart(2, "0");
  const url = `https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/all/${pad(month)}/${pad(day)}`;
  let payload;
  try {
    payload = await getJson(url, "wikimedia onthisday");
  } catch (error) {
    console.log(`[tv] news: ${redact(error.message)} -> no signal`);
    return { entry: { text: "there is no signal today", source: "no-signal" }, chosen: null, dropped: [] };
  }
  const raw = [...(payload.selected ?? []), ...(payload.events ?? [])];
  const items = raw
    .map((item) => ({
      year: Number(item.year),
      text: String(item.text ?? "").trim(),
      title: item.pages?.[0]?.title ?? undefined,
    }))
    .filter((item) => Number.isFinite(item.year) && item.text.length > 0);
  const seen = new Set();
  const unique = items.filter((item) => {
    const key = item.text.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const { kept, dropped } = tv.filterNews(unique);
  const chosen = tv.rankNews(kept)[0] ?? null;
  return {
    entry: { text: chosen ? tv.formatNews(chosen) : "there is no signal today", source: chosen ? "wikimedia" : "no-signal" },
    chosen,
    dropped,
  };
}

function recordFiltered(dropped) {
  let all = [];
  if (existsSync(tv.FILTERED_FILE)) {
    try {
      all = JSON.parse(readFileSync(tv.FILTERED_FILE, "utf8"));
    } catch {
      all = [];
    }
  }
  const keptFromOtherDays = all.filter((entry) => entry.date !== date);
  const today = dropped.map((item) => ({
    date,
    source: "wikimedia/onthisday",
    year: item.year,
    title: item.title ?? null,
    text: item.text,
    hits: item.hits,
  }));
  writeFileSync(tv.FILTERED_FILE, JSON.stringify([...keptFromOtherDays, ...today], null, 2) + "\n", "utf8");
  return today.length;
}

function previousEpisode() {
  if (!existsSync(tv.SERIAL_DIR)) return null;
  const files = readdirSync(tv.SERIAL_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort();
  const before = files.filter((name) => name.replace(/\.json$/, "") < date);
  if (before.length === 0) return null;
  try {
    return JSON.parse(readFileSync(join(tv.SERIAL_DIR, before[before.length - 1]), "utf8"));
  } catch {
    return null;
  }
}

async function writeSerial() {
  if (has("no-model")) return { entry: { text: "", source: "absent" }, episode: null };
  const previous = previousEpisode();
  const episodeNumber = previous ? previous.episode + 1 : 1;
  const seed = tv.serialSeed(date);
  const client = new LlamaClient({
    baseUrl: process.env.ARIA_LLM_URL ?? "http://127.0.0.1:8080",
    timeoutMs: 120_000,
    temperature: 0.8,
    maxTokens: 320,
    seed,
  });
  let last = "";
  let lastIssues = [];
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const prompt = tv.composeSerialMessages(episodeNumber, previous);
    const messages = [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }];
    if (lastIssues.length > 0) {
      messages.push({
        role: "user",
        content: `That was ${last.length} characters (${lastIssues.join(", ")}). Write exactly three sentences, ${tv.SERIAL_MIN_CHARS}–${tv.SERIAL_MAX_CHARS} characters in total. Episode text only.`,
      });
    }
    const result = await client.chat(messages, 320);
    last = result.text.trim();
    lastIssues = [];
    if (last.length < tv.SERIAL_MIN_CHARS) lastIssues.push("too short");
    if (last.length > tv.SERIAL_MAX_CHARS) lastIssues.push("too long");
    const banned = findBannedIn([last]);
    if (banned.length > 0) lastIssues.push(`banned: ${banned.join(", ")}`);
    if (lastIssues.length === 0) {
      const episode = {
        date,
        episode: episodeNumber,
        title: `episode ${episodeNumber}`,
        body: last,
        seed,
        previous: previous?.title ?? "",
      };
      mkdirSync(tv.SERIAL_DIR, { recursive: true });
      writeFileSync(join(tv.SERIAL_DIR, `${date}.json`), JSON.stringify(episode, null, 2) + "\n", "utf8");
      return { entry: { text: last, source: "serial", episode: episodeNumber }, episode };
    }
    console.log(`[tv] serial attempt ${attempt}: ${last.length} chars, ${lastIssues.join(", ")}`);
  }
  throw new Error(`serial did not pass inspection: ${lastIssues.join(", ")} (last ${last.length} chars)`);
}

async function main() {
  mkdirSync(tv.TV_DIR, { recursive: true });
  const weather = await fetchWeather();
  const news = await fetchNews();
  const droppedCount = recordFiltered(news.dropped);
  const serial = await writeSerial();

  const day = {
    date,
    generatedAt: new Date().toISOString(),
    slots: { morning: weather.entry, noon: news.entry, evening: serial.entry },
  };
  writeFileSync(join(tv.TV_DIR, `${date}.json`), JSON.stringify(day, null, 2) + "\n", "utf8");

  console.log(`[tv] ${date}`);
  console.log(`  07:00 ${day.slots.morning.source}: ${day.slots.morning.text}`);
  console.log(`  12:00 ${day.slots.noon.source}: ${day.slots.noon.text}`);
  console.log(`  19:00 ${day.slots.evening.source}: ${day.slots.evening.text || "(nothing)"}`);
  console.log(`[tv] filtered: ${droppedCount} entr${droppedCount === 1 ? "y" : "ies"} dropped today -> ${tv.FILTERED_FILE}`);
  if (weather.reading) {
    console.log(`[tv] weather reading: ${weather.reading.minC}..${weather.reading.maxC}C ${weather.reading.sky}`);
  } else {
    console.log("[tv] weather: no key (ARIA_OPENWEATHER_KEY / var/keys.json) -> no signal today");
  }

  const problems = tv.assertBroadcastClean(day, { names: keys.names });
  if (problems.length > 0) {
    console.log(`[tv] FAILED: broadcast text names a place or a coordinate: ${problems.join("; ")}`);
    process.exit(1);
  }
  if (serial.entry.text && (serial.entry.text.length < tv.SERIAL_MIN_CHARS || serial.entry.text.length > tv.SERIAL_MAX_CHARS)) {
    console.log(`[tv] FAILED: serial is ${serial.entry.text.length} chars`);
    process.exit(1);
  }
  console.log("[tv] OK: three slots written, no place names, serial in range");
}

main().catch((error) => {
  console.error(`[tv] failed: ${redact(error.message)}`);
  process.exit(1);
});
