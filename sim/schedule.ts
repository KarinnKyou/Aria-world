// Sleep 23:00-07:00 sits outside the day: phaseAt maps it to night, where only SLEEP is allowed.
export const DAY_START_MINUTE = 420;
export const DAY_END_MINUTE = 1440;
export const SLEEP_NODE_MINUTE = 1380;

export interface Phase {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly allowed: readonly string[];
}

export const DAY_PHASES: readonly Phase[] = [
  { id: "early", from: DAY_START_MINUTE, to: 540, allowed: ["BATHE", "COOK", "EAT", "WASH UP", "SIT", "TEND", "FISH", "READ MAIL", "WRITE LETTER"] },
  { id: "late-morning", from: 540, to: 720, allowed: ["TEND", "FISH", "WASH UP", "SIT", "WATCH", "READ MAIL", "WRITE LETTER"] },
  { id: "midday", from: 720, to: 840, allowed: ["COOK", "EAT", "WASH UP", "SIT", "READ MAIL", "WRITE LETTER"] },
  { id: "afternoon", from: 840, to: 1080, allowed: ["TEND", "FISH", "WATCH", "SIT", "READ MAIL", "WRITE LETTER"] },
  { id: "evening", from: 1080, to: SLEEP_NODE_MINUTE, allowed: ["BATHE", "COOK", "EAT", "WASH UP", "WATCH", "SIT", "READ MAIL", "WRITE LETTER"] },
  { id: "night", from: SLEEP_NODE_MINUTE, to: DAY_END_MINUTE, allowed: ["SLEEP"] },
];

export function phaseAt(minuteOfDay: number): Phase {
  for (const phase of DAY_PHASES) {
    if (minuteOfDay >= phase.from && minuteOfDay < phase.to) return phase;
  }
  return DAY_PHASES[DAY_PHASES.length - 1]!;
}

export function verbAllowedAt(minuteOfDay: number, verb: string): boolean {
  return phaseAt(minuteOfDay).allowed.includes(verb);
}

export function minutesUntilWake(minuteOfDay: number): number {
  const minutes = (DAY_START_MINUTE - minuteOfDay + 1440) % 1440;
  return minutes === 0 ? 1440 : minutes;
}

// Must stay after DELIVERY_MINUTE (09:30) and DAY_START_MINUTE; schedule.test.ts pins both.
export const CHECK_MAIL_MINUTE = 9 * 60 + 45;
