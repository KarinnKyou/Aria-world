import { isSunday } from "./dates";


export const DELIVERY_MINUTE = 9 * 60 + 30;
export const PICKUP_MINUTE = 16 * 60 + 30;


export { isSunday, weekdayNameOfDay, dateOfDay } from "./dates";

export type Direction = "in" | "out";

export interface UnverifiableAction {
  readonly verb: string;
  readonly sentence: string;
}

export interface Letter {
  readonly id: string;
  readonly direction: Direction;
  readonly from: string;
  readonly body: string;
  readonly writtenAt: number;
  deliveredAt: number | null;
  pickedUpAt: number | null;
  readAt: number | null;
  repliedAt: number | null;
  unverifiable?: readonly UnverifiableAction[];
  softClaims?: { readonly count: number; readonly verbs: readonly string[] };
  ownDoingsMentions?: number;
  sequencers?: readonly string[];
  styleRetried?: number;
}


export function splitMinutes(absolute: number): { dayIndex: number; minuteOfDay: number } {
  const dayIndex = Math.floor(absolute / 1440);
  const minuteOfDay = absolute - dayIndex * 1440;
  return { dayIndex, minuteOfDay };
}

export function clockLabel(absolute: number): string {
  const { minuteOfDay } = splitMinutes(absolute);
  const hh = Math.floor(minuteOfDay / 60);
  const mm = Math.floor(minuteOfDay % 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

// Sunday has no delivery and no pickup; both schedulers skip it, so keep them in step.
export function nextDeliveryAfter(now: number): number {
  const { dayIndex, minuteOfDay } = splitMinutes(now);
  if (!isSunday(dayIndex) && minuteOfDay < DELIVERY_MINUTE) {
    return dayIndex * 1440 + DELIVERY_MINUTE;
  }
  let day = dayIndex + 1;
  while (isSunday(day)) day += 1;
  return day * 1440 + DELIVERY_MINUTE;
}

export function nextPickupAfter(now: number): number {
  const { dayIndex, minuteOfDay } = splitMinutes(now);
  if (!isSunday(dayIndex) && minuteOfDay < PICKUP_MINUTE) {
    return dayIndex * 1440 + PICKUP_MINUTE;
  }
  let day = dayIndex + 1;
  while (isSunday(day)) day += 1;
  return day * 1440 + PICKUP_MINUTE;
}

export function dueForPickup(letters: readonly Letter[], now: number): Letter[] {
  return letters.filter(
    (letter) =>
      letter.direction === "in" &&
      letter.pickedUpAt === null &&
      letter.deliveredAt !== null &&
      letter.deliveredAt <= now,
  );
}

export function inHand(letters: readonly Letter[]): Letter[] {
  return letters.filter(
    (letter) => letter.direction === "in" && letter.pickedUpAt !== null && letter.readAt === null,
  );
}

export function scheduledPickup(writtenAt: number): number {
  const { dayIndex, minuteOfDay } = splitMinutes(writtenAt);
  if (!isSunday(dayIndex) && minuteOfDay < PICKUP_MINUTE) return dayIndex * 1440 + PICKUP_MINUTE;
  return nextPickupAfter(writtenAt);
}

export function dueForCollection(letters: readonly Letter[], now: number): Letter[] {
  return letters.filter(
    (letter) =>
      letter.direction === "out" &&
      letter.pickedUpAt === null &&
      letter.deliveredAt !== null &&
      scheduledPickup(letter.deliveredAt) <= now,
  );
}

export function awaitingReply(letters: readonly Letter[]): Letter[] {
  return letters.filter(
    (letter) => letter.direction === "in" && letter.readAt !== null && letter.repliedAt === null,
  );
}

export function wouldRunAt(now: number): { delivery: boolean; pickup: boolean; sunday: boolean } {
  const { dayIndex, minuteOfDay } = splitMinutes(now);
  const sunday = isSunday(dayIndex);
  return {
    sunday,
    delivery: !sunday && minuteOfDay === DELIVERY_MINUTE,
    pickup: !sunday && minuteOfDay === PICKUP_MINUTE,
  };
}
