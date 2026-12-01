
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function localMidnight(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

let startDate = localMidnight(new Date());

export function setCalendarStart(date: Date): void {
  startDate = localMidnight(date);
}

export function calendarStart(): Date {
  return startDate;
}

export function dateOfDay(dayIndex: number): Date {
  return new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + dayIndex);
}

export function weekdayIndexOfDay(dayIndex: number): number {
  return dateOfDay(dayIndex).getDay();
}

export function weekdayNameOfDay(dayIndex: number): string {
  return WEEKDAY_NAMES[weekdayIndexOfDay(dayIndex)]!;
}

export function isSunday(dayIndex: number): boolean {
  return weekdayIndexOfDay(dayIndex) === 0;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function dateLabelOfDay(dayIndex: number): string {
  const date = dateOfDay(dayIndex);
  return `${weekdayNameOfDay(dayIndex)}, ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

export function dateKeyOfDay(dayIndex: number): string {
  const date = dateOfDay(dayIndex);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function shortDateLabel(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[(month ?? 1) - 1] ?? ""}`.trim();
}

export function dayIndexOfDate(date: string): number | null {
  for (let day = 0; day <= 366; day += 1) {
    if (dateKeyOfDay(day) === date) return day;
  }
  return null;
}

export const WEEKDAY_NAME_LIST: readonly string[] = WEEKDAY_NAMES;
