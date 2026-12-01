
import "./styles/letters.css";

interface LetterView {
  readonly id: string;
  readonly direction: "in" | "out";
  readonly from: string;
  readonly body: string;
  readonly day: number;
  readonly weekday: string;
  readonly dateLabel: string;
  readonly time: string;
  readonly cameAt: number | null;
  readonly readAt: number | null;
  readonly repliedAt: number | null;
  readonly leftAt: number | null;
}

interface LettersView {
  readonly letters: readonly LetterView[];
}

const timelineEl = document.getElementById("timeline")!;
const formEl = document.getElementById("letter-form") as HTMLFormElement;
const bodyEl = document.getElementById("letter-body") as HTMLTextAreaElement;
const buttonEl = document.getElementById("post-letter") as HTMLButtonElement;
const statusEl = document.getElementById("compose-status")!;

const TITLE_BASELINE_IN_BOX = 0.78;
const LINK_UNDERLINE_IN_BOX = 0.79;

async function placeBackLink(): Promise<void> {
  const header = document.querySelector(".letters-head");
  const title = document.querySelector(".letters-title") as HTMLElement | null;
  const back = document.getElementById("letters-back");
  if (!header || !title || !back) return;
  await document.fonts.ready;
  const probe = document.createElement("span");
  probe.style.cssText =
    "position:absolute;visibility:hidden;white-space:pre;font-family:var(--font-family);font-size:1rem;";
  probe.textContent = "0000000000";
  document.body.append(probe);
  const charWidth = probe.getBoundingClientRect().width / 10;
  const titleStyle = getComputedStyle(title);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  ctx.font = `${titleStyle.fontWeight} ${titleStyle.fontSize} ${titleStyle.fontFamily}`;
  const titleTextWidth = ctx.measureText(title.textContent ?? "").width;
  probe.remove();
  const titleLineHeight = parseFloat(titleStyle.lineHeight);
  const linkLineHeight = parseFloat(getComputedStyle(back).lineHeight);
  (header as HTMLElement).style.position = "relative";
  back.style.left = `${titleTextWidth + charWidth}px`;
  const titleBaseline = titleLineHeight * TITLE_BASELINE_IN_BOX;
  back.style.top = `${titleBaseline - linkLineHeight * LINK_UNDERLINE_IN_BOX}px`;
}

function renderLetter(letter: LetterView): HTMLElement {
  const article = document.createElement("article");
  article.className = letter.direction === "in" ? "letter" : "letter is-hers";

  const head = document.createElement("p");
  head.className = "letter-head";
  head.textContent = `${letter.weekday}, ${letter.time} · from ${letter.from}`;
  article.append(head);

  for (const paragraph of letter.body.split(/\n{2,}/)) {
    const text = paragraph.trim();
    if (text.length === 0) continue;
    const p = document.createElement("p");
    p.className = "letter-prose";
    p.textContent = text;
    article.append(p);
  }

  if (letter.direction === "in" && letter.cameAt === null) {
    article.append(stateNote("not delivered yet"));
  } else if (letter.direction === "out" && letter.leftAt === null) {
    article.append(stateNote("still in the mailbox"));
  }
  return article;
}

function stateNote(text: string): HTMLElement {
  const note = document.createElement("p");
  note.className = "letter-note";
  note.textContent = text;
  return note;
}

function render(view: LettersView): void {
  if (view.letters.length === 0) {
    timelineEl.replaceChildren();
    timelineEl.hidden = true;
    return;
  }
  timelineEl.hidden = false;
  timelineEl.replaceChildren();

  const byDay = new Map<number, LetterView[]>();
  for (const letter of view.letters) {
    const bucket = byDay.get(letter.day);
    if (bucket) bucket.push(letter);
    else byDay.set(letter.day, [letter]);
  }
  const days = [...byDay.keys()].sort((left, right) => right - left);
  let newest = true;
  for (const day of days) {
    const letters = (byDay.get(day) ?? []).slice().sort((left, right) => left.time.localeCompare(right.time));
    const details = document.createElement("details");
    details.className = "day-group";
    details.open = newest;
    const summary = document.createElement("summary");
    const date = document.createElement("span");
    date.className = "day-date";
    date.textContent = letters[0]?.dateLabel ?? `day ${day}`;
    const count = document.createElement("span");
    count.className = "day-count";
    count.textContent = `${letters.length} ${letters.length === 1 ? "letter" : "letters"}`;
    summary.append(date, count);
    details.append(summary);
    for (const letter of letters) details.append(renderLetter(letter));
    timelineEl.append(details);
    newest = false;
  }
}
async function refresh(): Promise<void> {
  try {
    const response = await fetch("/letters", { cache: "no-store" });
    if (!response.ok) throw new Error(String(response.status));
    render((await response.json()) as LettersView);
  } catch {
    timelineEl.replaceChildren();
    timelineEl.hidden = true;
  }
}

formEl.addEventListener("submit", (event) => {
  event.preventDefault();
  void send();
});

async function send(): Promise<void> {
  const body = bodyEl.value.trim();
  if (body.length === 0) {
    statusEl.textContent = "the page is still blank";
    return;
  }
  buttonEl.disabled = true;
  statusEl.textContent = "putting it in the mailbox…";
  try {
    const response = await fetch("/letters", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body }),
    });
    if (!response.ok) throw new Error(String(response.status));
    bodyEl.value = "";
    statusEl.textContent = "in the mailbox.";
    await refresh();
  } catch {
    statusEl.textContent = "the mailbox is not there right now; try again when the house is running";
  } finally {
    buttonEl.disabled = false;
  }
}

void placeBackLink();
void refresh();

if (new URLSearchParams(location.search).has("debug")) {
  setTimeout(() => {
    const header = document.querySelector(".letters-head") as HTMLElement;
    const title = document.querySelector(".letters-title") as HTMLElement;
    const back = document.getElementById("letters-back") as HTMLElement;
    const compose = document.querySelector(".compose") as HTMLElement;
    const measure = document.createElement("pre");
    measure.id = "measure";
    measure.textContent = JSON.stringify({
      headerBottom: Number(header.getBoundingClientRect().bottom.toFixed(1)),
      titleBottom: Number(title.getBoundingClientRect().bottom.toFixed(1)),
      linkTop: Number(back.getBoundingClientRect().top.toFixed(1)),
      linkBottom: Number(back.getBoundingClientRect().bottom.toFixed(1)),
      linkLeft: Number(back.getBoundingClientRect().left.toFixed(1)),
      titleLeft: Number(title.getBoundingClientRect().left.toFixed(1)),
      composeTop: Number(compose.getBoundingClientRect().top.toFixed(1)),
      timelineDisplay: getComputedStyle(timelineEl).display,
      lineHeight: parseFloat(getComputedStyle(document.body).lineHeight),
      backLineHeight: parseFloat(getComputedStyle(back).lineHeight),
      titleLineHeight: parseFloat(getComputedStyle(title).lineHeight),
    });
    document.body.append(measure);
  }, 1200);
}
setInterval(() => void refresh(), 20000);
