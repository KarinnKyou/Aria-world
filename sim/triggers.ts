
import type { Needs } from "./needs";
import { hardNeed } from "./needs";
import { SLEEP_NODE_MINUTE } from "./schedule";

export const STALE_AFTER_MINUTES = 120;
export const REMEDY: Record<string, string[]> = {
  "very hungry": ["EAT"],
  exhausted: ["SLEEP", "SIT"],
  "uncomfortably dirty": ["BATHE", "WASH UP"],
};

export interface TriggerInput {
  readonly needs: Needs;
  readonly hasActivity: boolean;
  readonly hasMove: boolean;
  readonly hasPending: boolean;
  readonly currentVerb: string | null;
  readonly pendingVerb?: string | null;
  readonly lastInterruptMinute?: number;
  readonly minuteOfDay: number;
  readonly absoluteMinute?: number;
  readonly lastDecisionMinute: number;
  readonly lastHardNeed: string | null;
}

export interface TriggerResult {
  readonly trigger: string | null;
  readonly hardNeedNow: string | null;
  readonly interrupt: boolean;
}

export function nextTrigger(input: TriggerInput): TriggerResult {
  const hard = hardNeed(input.needs);
  const idle = !input.hasActivity && !input.hasMove && !input.hasPending;
  const now = input.absoluteMinute ?? input.minuteOfDay;

  const asleep = input.currentVerb === "SLEEP" || input.pendingVerb === "SLEEP";
  const cooled = input.lastInterruptMinute === undefined
    ? true
    : now - input.lastInterruptMinute >= 30;

  if (hard && hard !== input.lastHardNeed && !asleep && cooled) {
    const remedy = REMEDY[hard] ?? [];
    const alreadyDoing = input.currentVerb !== null && remedy.includes(input.currentVerb);
    if (!alreadyDoing) {
      return { trigger: `need:${hard}`, hardNeedNow: hard, interrupt: input.hasActivity };
    }
  }

  if (
    input.minuteOfDay >= SLEEP_NODE_MINUTE &&
    input.currentVerb !== "SLEEP" &&
    input.pendingVerb !== "SLEEP"
  ) {
    return { trigger: "night", hardNeedNow: hard, interrupt: input.hasActivity };
  }

  if (idle) {
    if (now - input.lastDecisionMinute >= STALE_AFTER_MINUTES) {
      return { trigger: "stale", hardNeedNow: hard, interrupt: false };
    }
    return { trigger: "idle", hardNeedNow: hard, interrupt: false };
  }

  return { trigger: null, hardNeedNow: hard, interrupt: false };
}
