
import "./styles/ui.css";
import "./styles/calendar.css";
import { element, renderArchiveDay, setupCalendar, todayKey, type ArchiveDay } from "./calendar";
import { SUBTITLE } from "./ui/copy";
import { WORLD } from "./world/world-data";
import { placeAnchor, planPlaces, renderPlan } from "./world/plan";

interface LiveState {
  readonly sentence: string;
  readonly time: string;
  readonly gameMinute?: number;
  readonly speed?: number;
  readonly today: string;
  readonly needs: Record<string, number>;
  readonly activity: { verb: string; target: string; readonly startMinute?: number } | null;
  readonly goingTo: string | null;
  readonly degraded: boolean;
  readonly pos: [number, number];
  readonly tv?: ArchiveDay["tv"];
  readonly dayClosed?: boolean;
}

interface JournalRow {
  readonly time: string;
  readonly sentence: string;
}

const dayEl = document.getElementById("meta-day")!;
const weatherEl = document.getElementById("meta-weather")!;
const sentenceEl = document.getElementById("live-sentence")!;
const nowEl = document.getElementById("meta-now")!;
const journalEl = document.getElementById("journal")!;
const countEl = document.getElementById("journal-count")!;
const diaryEl = document.getElementById("diary")!;
const planEl = document.getElementById("plan")!;
const planPlacesList = planPlaces(WORLD);

let renderedRows = 0;
let lastRowTime = "";
let ghostRow: HTMLElement | null = null;
let ghostText = "";
let lastDiary = "";

let dayClosed = false;
let currentDay = 0;
let dayKnown = false;
let resetOwed = false;
let pendingRows: JournalRow[] = [];
let lastState: LiveState | null = null;
const renderLog: string[] = [];
let renderLogEl: HTMLElement | null = null;

function logRender(source: string, state: LiveState): void {
  const line =
    `[ui] render dayClosed=${state.dayClosed === true} source=${source} time=${state.time} ` +
    `day=${dayOf(state)} activity=${state.activity ? `${state.activity.verb} ${state.activity.target}` : "-"} ` +
    `rows=${renderedRows}`;
  console.log(line);
  renderLog.push(line);
  while (renderLog.length > 24) renderLog.shift();
  if (renderLogEl) renderLogEl.textContent = renderLog.join("\n");
  document.body.dataset.dayClosed = String(state.dayClosed === true);
}

function dayOf(state: LiveState): number {
  return typeof state.gameMinute === "number" ? Math.floor(state.gameMinute / 1440) : 0;
}

function minuteOfClock(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function rowsOfToday(rows: readonly JournalRow[], nowMinute: number): JournalRow[] {
  const today: JournalRow[] = [];
  let limit = nowMinute;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row) break;
    const minute = minuteOfClock(row.time);
    if (minute === null || minute > limit) break;
    today.push(row);
    limit = minute;
  }
  return today.reverse();
}

function resetJournalForNewDay(reason: string): void {
  resetOwed = false;
  const flushed = pendingRows.length;
  for (const row of pendingRows) appendRow(row, true);
  pendingRows = [];
  const cleared = renderedRows;
  journalEl.replaceChildren();
  renderedRows = 0;
  lastRowTime = "";
  ghostRow = null;
  ghostText = "";
  countEl.textContent = "00";
  const note = `[ui] journal: ${reason} -> flushed ${flushed} pending row(s), cleared ${cleared}`;
  console.log(note);
  renderLog.push(note);
  while (renderLog.length > 24) renderLog.shift();
  if (renderLogEl) renderLogEl.textContent = renderLog.join("\n");
}

function noteDay(day: number): void {
  if (!dayKnown) {
    dayKnown = true;
    currentDay = day;
    return;
  }
  if (day === currentDay) return;
  currentDay = day;
  resetOwed = true;
  if (!dayClosed) resetJournalForNewDay(`crossed into day ${day}`);
}

let clockAnchor: { gameMinute: number; atMs: number; speed: number } | null = null;

function formatGameMinute(absolute: number): string {
  const minuteOfDay = ((absolute % 1440) + 1440) % 1440;
  const hh = Math.floor(minuteOfDay / 60);
  const mm = Math.floor(minuteOfDay % 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function anchorClock(state: LiveState): void {
  if (typeof state.gameMinute !== "number" || typeof state.speed !== "number") return;
  clockAnchor = { gameMinute: state.gameMinute, atMs: performance.now(), speed: state.speed };
  renderNow();
}

function renderNow(): void {
  if (!clockAnchor) return;
  const elapsedMs = performance.now() - clockAnchor.atMs;
  const advanced = (elapsedMs / 1000) * clockAnchor.speed / 60;
  const text = formatGameMinute(clockAnchor.gameMinute + advanced);
  if (nowEl.textContent !== text) nowEl.textContent = text;
}

function splitToday(today: string): { day: string; weather: string } {
  const parts = today.split(". ").map((part) => part.trim()).filter((part) => part.length > 0);
  const day = (parts[0] ?? today).replace(/\.$/, "");
  const weather = (parts[1] ?? "").replace(/\.$/, "");
  return { day, weather };
}

function renderGhost(state: LiveState): void {
  const active = state.activity !== null && state.activity !== undefined;
  const sameMinute = lastRowTime === state.time;
  if (!active || sameMinute || dayClosed) {
    if (ghostRow) {
      ghostRow.remove();
      ghostRow = null;
      ghostText = "";
    }
    return;
  }
  const text = state.sentence.replace(/\.$/, "").toLowerCase();
  const stamp =
    typeof state.activity?.startMinute === "number" ? formatGameMinute(state.activity.startMinute) : state.time;
  if (!ghostRow) {
    const line = document.createElement("div");
    line.className = "journal-row is-ghost";
    const time = document.createElement("span");
    time.className = "journal-time";
    const body = document.createElement("span");
    line.append(time, body);
    journalEl.appendChild(line);
    ghostRow = line;
  }
  const timeEl = ghostRow.querySelector(".journal-time")!;
  if (timeEl.textContent !== stamp) timeEl.textContent = stamp;
  const bodyEl = ghostRow.querySelector("span:last-child")!;
  if (ghostText !== text) {
    bodyEl.textContent = text;
    ghostText = text;
  }
}

function setLive(state: LiveState): void {
  if (state.tv !== undefined) renderLiveTv(state.tv ?? null);
  const { day, weather } = splitToday(state.today);
  if (dayEl.textContent !== day) dayEl.textContent = day;
  if (weatherEl.textContent !== weather) weatherEl.textContent = weather;
  if (sentenceEl.textContent !== state.sentence) sentenceEl.textContent = state.sentence;
  anchorClock(state);
  if (!clockAnchor) nowEl.textContent = state.time;
  const wasClosed = dayClosed;
  dayClosed = state.dayClosed === true;
  noteDay(dayOf(state));
  if (wasClosed && !dayClosed && resetOwed) {
    resetJournalForNewDay(`woke up, day ${currentDay}`);
  } else if (wasClosed && !dayClosed) {
    for (const row of pendingRows) appendRow(row, true);
    pendingRows = [];
  }
  lastState = state;
  logRender("state", state);
  renderGhost(state);
  setPlan(state.goingTo ? null : state.pos);
  if (wasClosed !== dayClosed) {
    applyMode(calendar?.selected() !== null);
    if (dayClosed) void loadClosedDayDiary();
  }
}

async function loadClosedDayDiary(): Promise<void> {
  for (let attempt = 0; attempt < 60 && dayClosed; attempt += 1) {
    if (await readArchiveDiary()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function readArchiveDiary(): Promise<boolean> {
  try {
    const response = await fetch(`archive/${todayKey()}.json`, { cache: "no-store" });
    if (!response.ok) return false;
    const text = (((await response.json()) as ArchiveDay).diary ?? "").trim();
    if (text.length === 0) return false;
    if (text !== lastDiary) {
      lastDiary = text;
      diaryEl.textContent = text;
    }
    console.log(`[ui] closed-day diary: ${text.length} chars from archive/${todayKey()}.json`);
    return true;
  } catch {
    return false;
  }
}

function appendRow(row: JournalRow, backfill = false): void {
  if (dayClosed && !backfill) {
    pendingRows.push(row);
    while (pendingRows.length > 8) pendingRows.shift();
    return;
  }
  const line = document.createElement("div");
  line.className = "journal-row";
  const time = document.createElement("span");
  time.className = "journal-time";
  time.textContent = row.time;
  const text = document.createElement("span");
  text.textContent = row.sentence;
  line.append(time, text);
  journalEl.appendChild(line);
  renderedRows += 1;
  lastRowTime = row.time;
  if (ghostRow) journalEl.appendChild(ghostRow);
  countEl.textContent = String(renderedRows).padStart(2, "0");
}

async function loadDiary(): Promise<void> {
  try {
    const response = await fetch("/diary", { cache: "no-store" });
    if (!response.ok) return;
    const text = (await response.text()).trim();
    if (text.length > 0 && text !== lastDiary) {
      lastDiary = text;
      diaryEl.textContent = text;
    }
  } catch {
  }
}

function connect(): void {
  const source = new EventSource("/stream");
  source.addEventListener("state", (event) => {
    setLive(JSON.parse((event as MessageEvent).data) as LiveState);
  });
  source.addEventListener("journal", (event) => {
    appendRow(JSON.parse((event as MessageEvent).data) as JournalRow);
  });
}

async function boot(): Promise<void> {
  const theme = new URLSearchParams(location.search).get("theme");
  if (theme === "dark" || theme === "light") {
    document.documentElement.dataset.theme = theme;
  }
  if (new URLSearchParams(location.search).has("debug")) {
    renderLogEl = document.createElement("pre");
    renderLogEl.id = "render-log";
    document.body.append(renderLogEl);
  }
  const subtitleEl = document.querySelector(".subtitle");
  if (subtitleEl) subtitleEl.textContent = SUBTITLE;
  try {
    const response = await fetch("/state", { cache: "no-store" });
    if (!response.ok) throw new Error(String(response.status));
    setLive((await response.json()) as LiveState);
    const rows = await fetch("/journal", { cache: "no-store" });
    if (rows.ok) {
      const all = (await rows.json()) as JournalRow[];
      const gameMinute = lastState?.gameMinute;
      const nowMinute = typeof gameMinute === "number" ? ((gameMinute % 1440) + 1440) % 1440 : null;
      const today = nowMinute === null ? all : rowsOfToday(all, nowMinute);
      for (const row of today) appendRow(row, true);
    }
    if (lastState) logRender("backfill", lastState);
    await loadDiary();
    if (!location.search.includes("static")) {
      connect();
      setInterval(() => void loadDiary(), 10000);
    }
    setInterval(renderNow, 1000);
    setInterval(() => void resyncClock(), 60000);
    document.body.dataset.mode = "live";
    liveAvailable = true;
    applyMode(calendar?.selected() !== null);
    if (dayClosed) void loadClosedDayDiary();
  } catch (error) {
    console.warn("[ui] no live service:", error);
  }
  setPlan(null);
  addLettersLink();
  setupCalendarBlock();
  if (liveAvailable) {
    void refreshLiveLetters();
    setInterval(() => void refreshLiveLetters(), 20000);
  } else {
    applyMode(false);
  }
}

async function refreshLiveLetters(): Promise<void> {
  try {
    const response = await fetch("/letters", { cache: "no-store" });
    if (!response.ok) return;
    renderLiveLetters((await response.json()) as Parameters<typeof renderLiveLetters>[0]);
  } catch {
  }
}

async function resyncClock(): Promise<void> {
  try {
    const response = await fetch("/state", { cache: "no-store" });
    if (response.ok) setLive((await response.json()) as LiveState);
  } catch {
  }
}

function addLettersLink(): void {
  const figure = document.querySelector("figure");
  if (!figure) return;
  const anchor = placeAnchor(WORLD, "mailbox");
  if (!anchor) return;
  figure.style.position = "relative";
  figure.style.setProperty("--mailbox-col", String(anchor.col));
  figure.style.setProperty("--mailbox-row", String(anchor.row));
  figure.style.setProperty("--mailbox-bottom-row", String(anchor.bottomRow));

  const holder = document.createElement("span");
  holder.style.position = "absolute";
  holder.style.left = "calc((var(--mailbox-col) + 2) * 1ch)";
  holder.style.top =
    "calc((var(--mailbox-bottom-row) - 1) * var(--line-height) + 0.625 * var(--line-height))";
  holder.style.margin = "0";
  holder.style.whiteSpace = "nowrap";
  holder.style.fontSize = "1rem";
  holder.style.lineHeight = "var(--line-height)";

  const link = document.createElement("a");
  link.href = "./letters.html";
  link.textContent = "letters";
  link.style.fontSize = "0.875rem";
  link.style.color = "var(--text-color-alt)";
  link.style.textDecoration = "underline";
  holder.append(link);
  figure.append(holder);



  if (new URLSearchParams(location.search).has("debug")) {
    const linkRect = link.getBoundingClientRect();
    const planRect = planEl.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(planEl).lineHeight);
    const measure = document.createElement("pre");
    measure.id = "measure";
    measure.textContent = JSON.stringify({
      linkLeft: Number(linkRect.left.toFixed(1)),
      linkBottom: Number(linkRect.bottom.toFixed(1)),
      linkTop: Number(linkRect.top.toFixed(1)),
      planTop: Number(planRect.top.toFixed(1)),
      lineHeight,
      bottomRow: anchor.bottomRow,
      boxBottomY: Number((planRect.top + anchor.bottomRow * lineHeight + lineHeight / 2).toFixed(1)),
    });
    document.body.append(measure);
  }
}


function setPlan(pos: readonly [number, number] | null): void {
  const text = renderPlan(WORLD, planPlacesList, pos ? { x: pos[0], y: pos[1] } : { x: -1, y: -1 });
  planEl.textContent = text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n");
}

const liveSections = {
  journal: document.getElementById("journal-section")!,
  diaryRule: document.getElementById("diary-rule")!,
  diary: document.getElementById("diary-section")!,
  letters: document.getElementById("letters-section")!,
  tv: document.getElementById("tv-section")!,
};
const archiveRule = document.getElementById("archive-rule")!;
const archiveDay = document.getElementById("archive-day")!;
const archiveBody = document.getElementById("archive-body")!;
const lettersInEl = document.getElementById("letters-in")!;
const lettersOutEl = document.getElementById("letters-out")!;
const lettersInCount = document.getElementById("letters-in-count")!;
const lettersOutCount = document.getElementById("letters-out-count")!;
const tvLinesEl = document.getElementById("tv-lines") as HTMLElement;

let liveAvailable = false;
let calendar: ReturnType<typeof setupCalendar> | null = null;

function applyMode(archived: boolean): void {
  const live = liveAvailable && !archived;
  liveSections.journal.hidden = !live;
  liveSections.tv.hidden = !live || !dayClosed;
  liveSections.letters.hidden = !live || !dayClosed;
  liveSections.diaryRule.hidden = true;
  liveSections.diary.hidden = !live || !dayClosed;
  archiveRule.hidden = true;
  archiveDay.hidden = !archived;
  if (!archived) archiveBody.replaceChildren();
}

function goToday(): void {
  calendar?.clear();
  applyMode(false);
}

async function showArchive(date: string): Promise<void> {
  applyMode(true);
  archiveBody.replaceChildren();
  try {
    const response = await fetch(`archive/${date}.json`, { cache: "no-store" });
    if (!response.ok) {
      archiveBody.append(element("p", "day-empty", "no archive for that day"));
      return;
    }
    const day = (await response.json()) as ArchiveDay;
    const head = element("div", "day-view-head");
    head.append(element("h2", "day-view-title", day.date));
    const back = element("a", "day-view-back", "back to today");
    back.href = "#";
    back.addEventListener("click", (event) => {
      event.preventDefault();
      goToday();
    });
    head.append(back);
    archiveBody.append(head);
    const rest = element("div");
    renderArchiveDay(rest, day);
    rest.querySelector(".day-view-head")?.remove();
    archiveBody.append(rest);
  } catch {
    archiveBody.append(element("p", "day-empty", "no archive for that day"));
  }
}

function setupCalendarBlock(): void {
  const figure = document.querySelector("figure");
  if (!figure) return;
  figure.style.display = "flex";
  figure.style.alignItems = "flex-start";
  figure.style.gap = "2ch";
  const calendarEl = element("section", "calendar");
  calendarEl.id = "calendar";
  calendarEl.style.marginTop = "0";
  figure.append(calendarEl);
  calendar = setupCalendar(calendarEl, {
    onSelect: (date) => void showArchive(date),
    onToday: () => applyMode(false),
    isLive: () => liveAvailable,
  });
  const deepLink = new URLSearchParams(location.search).get("date");
  if (deepLink) {
    void calendar.refresh().then(() => {
      calendar?.select(deepLink);
      void showArchive(deepLink);
    });
  }
}

function renderLiveLetters(view: { letters: readonly { id: string; direction: string; from: string; body: string; deliveredAt?: number | null; writtenAt?: number | null }[] }): void {
  const today = todayKey();
  const stamp = (minute: number | null | undefined): string => {
    if (typeof minute !== "number") return "";
    const total = ((minute % 1440) + 1440) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  };
  const inList = view.letters.filter((letter) => letter.direction === "in" && typeof letter.deliveredAt === "number" && stamp(letter.deliveredAt).length > 0);
  const outList = view.letters.filter((letter) => letter.direction === "out");
  const inToday = inList.filter((letter) => Math.floor((letter.deliveredAt ?? 0) / 1440) === Math.floor((view.letters.at(-1)?.deliveredAt ?? 0) / 1440));
  void today;
  void inToday;
  const render = (host: HTMLElement, countEl: HTMLElement, list: readonly { id: string; from: string; body: string; at?: string }[]): void => {
    host.replaceChildren();
    countEl.textContent = list.length > 0 ? String(list.length) : "";
    if (list.length === 0) host.append(element("p", "day-empty", "nothing"));
    for (const letter of list) {
      const article = element("article", "day-letter");
      article.append(element("p", "letter-meta", `${letter.at ?? ""} \u00b7 ${letter.from}`));
      article.append(element("p", "letter-body", letter.body));
      host.append(article);
    }
  };
  const incoming = inList.map((letter) => ({ id: letter.id, from: letter.from, body: letter.body, at: stamp(letter.deliveredAt) }));
  const outgoing = outList.map((letter) => ({ id: letter.id, from: letter.from, body: letter.body, at: stamp(letter.writtenAt) }));
  render(lettersInEl, lettersInCount, incoming);
  render(lettersOutEl, lettersOutCount, outgoing);
  applyMode(calendar?.selected() !== null);
}

function renderLiveTv(tv: ArchiveDay["tv"]): void {
  tvLinesEl.replaceChildren();
  if (tv === null || tv === undefined) {
    for (const time of ["07:00", "12:00", "19:00"]) {
      const row = element("div", "journal-row");
      row.append(element("span", "journal-time", time));
      row.append(element("span", undefined, "nothing on"));
      tvLinesEl.append(row);
    }
    applyMode(calendar?.selected() !== null);
    return;
  }
  for (const [slot, time] of [
    ["morning", "07:00"],
    ["noon", "12:00"],
    ["evening", "19:00"],
  ] as const) {
    const entry = tv?.[slot];
    const row = element("div", "journal-row");
    row.append(element("span", "journal-time", time));
    row.append(element("span", undefined, entry?.text ? `${entry.text} (${entry.source})` : "nothing on"));
    tvLinesEl.append(row);
  }
  applyMode(calendar?.selected() !== null);
}
void boot();
