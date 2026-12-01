
const WEEKDAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;

export interface ArchiveIndexEntry {
  readonly date: string;
  readonly journal: number;
  readonly letters: number;
  readonly tv: boolean;
  readonly partial: boolean;
}

export interface ArchiveIndex {
  readonly generatedAt: string;
  readonly days: readonly ArchiveIndexEntry[];
}

export interface ArchiveLine {
  readonly time: string;
  readonly minute: number;
  readonly text: string;
  readonly verb: string;
}

export interface ArchiveLetter {
  readonly id: string;
  readonly from: string;
  readonly body: string;
  readonly at: string;
}

export interface ArchiveDay {
  readonly date: string;
  readonly generatedAt: string;
  readonly run: string;
  readonly dayIndex: number;
  readonly partial: boolean;
  readonly journal: readonly ArchiveLine[];
  readonly diary: string | null;
  readonly letters: { readonly in: readonly ArchiveLetter[]; readonly out: readonly ArchiveLetter[] };
  readonly tv: { readonly morning?: { text: string; source: string }; readonly noon?: { text: string; source: string }; readonly evening?: { text: string; source: string } } | null;
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function dateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}

export function todayKey(now: Date = new Date()): string {
  return dateKey(now.getFullYear(), now.getMonth(), now.getDate());
}

function monthLabel(date: Date): string {
  return date.toLocaleString("en-GB", { month: "long", year: "numeric" });
}

const inkContext = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");

const RASTER_TRIM_PX = 2;

function fontOf(node: Element): string {
  const style = getComputedStyle(node);
  const stretch = style.fontStretch && style.fontStretch !== "normal" ? ` ${style.fontStretch}` : "";
  return `${style.fontStyle} ${style.fontWeight}${stretch} ${style.fontSize} ${style.fontFamily}`;
}

function inkOf(text: string, font: string): { left: number; right: number; advance: number } {
  if (!inkContext) return { left: 0, right: 0, advance: 0 };
  inkContext.font = font;
  const metrics = inkContext.measureText(text);
  return {
    left: -metrics.actualBoundingBoxLeft,
    right: metrics.actualBoundingBoxRight,
    advance: metrics.width,
  };
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

export interface CalendarApi {
  select: (date: string) => void;
  clear: () => void;
  refresh: () => Promise<void>;
  selected: () => string | null;
}

export interface MonthStepMetrics {
  readonly mInkLeft: number;
  readonly arrowInkLeft: number;
  readonly nInkRight: number;
  readonly arrowInkRight: number;
  readonly shift: number;
}

export interface CalendarOptions {
  onSelect: (date: string) => void;
  onToday: () => void;
  isLive: () => boolean;
}

export function setupCalendar(root: HTMLElement, options: CalendarOptions): CalendarApi {
  const bar = element("div", "month-bar");
  const prev = element("button", "month-step", "\u2190") as HTMLButtonElement;
  prev.type = "button";
  prev.ariaLabel = "previous month";
  const label = element("h2", "month-label");
  const next = element("button", "month-step", "\u2192") as HTMLButtonElement;
  next.type = "button";
  next.ariaLabel = "next month";
  bar.append(prev, label, next);
  const grid = element("div", "month-grid");
  root.append(bar, grid);

  let archived = new Map<string, ArchiveIndexEntry>();
  let month = startOfMonth(new Date());
  let selected: string | null = null;
  let headCells: HTMLElement[] = [];

  function startOfMonth(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  function alignMonthStep(): MonthStepMetrics {
    const empty: MonthStepMetrics = { mInkLeft: 0, arrowInkLeft: 0, nInkRight: 0, arrowInkRight: 0, shift: 0 };
    const first = headCells[0];
    const last = headCells[headCells.length - 1];
    if (!first || !last) return empty;
    const headStyle = getComputedStyle(first);
    const spacing = parseFloat(headStyle.letterSpacing) || 0;
    const headFont = fontOf(first);
    const glyphM = inkOf("M", headFont);
    const glyphN = inkOf("N", headFont);
    const unitWidth = glyphM.advance + spacing;
    const headBoxWidth = unitWidth * 3;
    const mInkLeft = first.getBoundingClientRect().right - headBoxWidth + glyphM.left;
    const nInkRight = last.getBoundingClientRect().right - headBoxWidth + unitWidth * 2 + glyphN.right;
    const arrowFont = fontOf(prev);
    const glyphPrev = inkOf("\u2190", arrowFont);
    const glyphNext = inkOf("\u2192", arrowFont);

    let shift = parseFloat(getComputedStyle(prev).marginLeft) || 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const arrowInkLeft = prev.getBoundingClientRect().left + glyphPrev.left;
      const remaining = mInkLeft + RASTER_TRIM_PX - arrowInkLeft;
      if (Math.abs(remaining) <= 0.25) break;
      shift += remaining;
      prev.style.marginLeft = `${round2(shift)}px`;
    }

    const arrowInkLeft = prev.getBoundingClientRect().left + glyphPrev.left;
    const arrowInkRight = next.getBoundingClientRect().left + glyphNext.right;
    return {
      mInkLeft: round2(mInkLeft),
      arrowInkLeft: round2(arrowInkLeft),
      nInkRight: round2(nInkRight),
      arrowInkRight: round2(arrowInkRight),
      shift: round2(shift),
    };
  }

  function render(): void {
    label.textContent = monthLabel(month);
    grid.replaceChildren();
    const table = element("table", "month-table");
    const cols = element("colgroup");
    for (let index = 0; index < 7; index += 1) cols.append(element("col"));
    table.append(cols);
    const head = element("thead");
    const headRow = element("tr");
    for (const name of WEEKDAYS) headRow.append(element("th", "weekday", name));
    head.append(headRow);
    table.append(head);

    const body = element("tbody");
    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    const firstWeekday = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const today = todayKey();
    const cells: HTMLElement[] = [];
    for (let blank = 0; blank < firstWeekday; blank += 1) cells.push(element("td"));
    for (let day = 1; day <= daysInMonth; day += 1) {
      const key = dateKey(year, monthIndex, day);
      const isFuture = key > today;
      const entry = isFuture ? undefined : archived.get(key);
      const cell = element("td");
      const button = element("button", "day") as HTMLButtonElement;
      button.type = "button";
      button.dataset.date = key;
      button.textContent = String(day);
      if (entry) button.classList.add("is-archived");
      if (key === today && options.isLive()) button.classList.add("is-today");
      if (key === selected) button.classList.add("is-selected");
      if (!entry && !(key === today && options.isLive())) button.setAttribute("aria-disabled", "true");
      cell.append(button);
      cells.push(cell);
    }
    while (cells.length % 7 !== 0) cells.push(element("td"));
    for (let index = 0; index < cells.length; index += 7) {
      const row = element("tr");
      for (const cell of cells.slice(index, index + 7)) row.append(cell);
      body.append(row);
    }
    table.append(body);
    grid.append(table);
    headCells = [...headRow.querySelectorAll("th")] as HTMLElement[];
    alignMonthStep();
  }

  function shift(delta: number): void {
    month = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    render();
  }

  async function refresh(): Promise<void> {
    try {
      const response = await fetch("archive/index.json", { cache: "no-store" });
      if (response.ok) {
        const index = (await response.json()) as ArchiveIndex;
        archived = new Map(index.days.map((entry) => [entry.date, entry]));
      }
    } catch {
    }
    render();
  }

  grid.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("button.day") as HTMLButtonElement | null;
    const date = button?.dataset.date;
    if (!date || date > todayKey()) return;
    if (date === todayKey()) {
      selected = null;
      render();
      options.onToday();
      return;
    }
    if (!archived.has(date)) return;
    selected = date;
    render();
    options.onSelect(date);
  });
  prev.addEventListener("click", () => shift(-1));
  next.addEventListener("click", () => shift(1));

  void refresh();
  if (typeof document !== "undefined" && document.fonts) {
    void document.fonts.ready.then(() => {
      render();
      if (new URLSearchParams(location.search).has("debug")) {
        const pre = element("pre");
        pre.id = "measure-calendar";
        pre.textContent = JSON.stringify(alignMonthStep());
        document.body.append(pre);
      }
    });
  }

  return {
    select: (date) => {
      if (date > todayKey() || !archived.has(date)) return;
      selected = date;
      const parsed = new Date(`${date}T00:00:00`);
      month = startOfMonth(parsed);
      render();
    },
    clear: () => {
      selected = null;
      render();
    },
    refresh,
    selected: () => selected,
  };
}

export function renderArchiveDay(container: HTMLElement, day: ArchiveDay): void {
  container.replaceChildren();
  const activity = element("section", "day-view");
  const head = element("div", "day-view-head");
  head.append(element("h2", "day-view-title", day.date));
  head.append(
    element(
      "span",
      "day-view-sub",
      `${day.journal.length} ${day.journal.length === 1 ? "entry" : "entries"}${day.partial ? " · partial" : ""}`,
    ),
  );
  activity.append(head);
  const journal = element("div", "journal");
  if (day.journal.length === 0) journal.append(element("p", "day-empty", "nothing happened"));
  for (const line of day.journal) {
    const row = element("div", "journal-row");
    row.append(element("span", "journal-time", line.time));
    row.append(element("span", undefined, line.text));
    journal.append(row);
  }
  activity.append(journal);
  container.append(activity);

  const tv = element("section", "day-view");
  tv.append(element("h2", undefined, "TELEVISION"));
  const tvList = element("div", "journal");
  if (!day.tv) {
    tvList.append(element("p", "day-empty", "no broadcast"));
  } else {
    for (const [slot, time] of [
      ["morning", "07:00"],
      ["noon", "12:00"],
      ["evening", "19:00"],
    ] as const) {
      const entry = day.tv[slot];
      const row = element("div", "journal-row");
      row.append(element("span", "journal-time", time));
      row.append(element("span", undefined, entry?.text ? `${entry.text} (${entry.source})` : "nothing on"));
      tvList.append(row);
    }
  }
  tv.append(tvList);
  container.append(tv);

  for (const [direction, label] of [
    ["in", "LETTERS IN"],
    ["out", "LETTERS OUT"],
  ] as const) {
    const section = element("section", "day-view");
    section.append(element("h2", undefined, label));
    const list = direction === "in" ? day.letters.in : day.letters.out;
    if (list.length === 0) section.append(element("p", "day-empty", "nothing"));
    for (const letter of list) {
      const article = element("article", "day-letter");
      article.append(element("p", "letter-meta", `${letter.at} \u00b7 ${letter.from}`));
      article.append(element("p", "letter-body", letter.body));
      section.append(article);
    }
    container.append(section);
  }

  const diary = element("section", "day-view");
  diary.append(element("h2", undefined, "DIARY"));
  diary.append(element("p", "prose", day.diary ?? "nothing written"));
  container.append(diary);
}
