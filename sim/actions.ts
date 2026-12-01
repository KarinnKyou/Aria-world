
import type { Needs } from "./needs";
import { clamp } from "./needs";

export type Rng = () => number;

export interface ActionOutcome {
  readonly needs: Needs;
  readonly facts: string[];
}

export interface ActionSpec {
  readonly verb: string;
  readonly target: string;
  readonly hint: string;
  readonly maxPerDay?: number;
  readonly minutes: readonly [number, number];
  readonly requires?: (needs: Needs) => string | null;
  readonly effect: (needs: Needs, rng: Rng) => ActionOutcome;
}

function clampAdd(value: number, delta: number): number {
  return clamp(value + delta);
}

export const ACTIONS: readonly ActionSpec[] = [
  {
    verb: "SLEEP",
    target: "bed",
    minutes: [420, 480],
    hint: "sleep until morning and wake rested",
    effect: (needs) => ({ needs: { ...needs }, facts: ["woke up"] }),
  },
  {
    verb: "BATHE",
    target: "bathtub",
    minutes: [20, 20],
    hint: "washes you properly clean",
    requires: (needs) => (needs.hygiene < 95 ? null : "already clean"),
    effect: (needs) => ({
      needs: { ...needs, hygiene: 100, energy: clampAdd(needs.energy, 5) },
      facts: ["washed properly"],
    }),
  },
  {
    verb: "COOK",
    target: "stove",
    minutes: [25, 25],
    hint: "turns ingredients into a meal",
    requires: (needs) => (needs.food >= 1 ? null : "nothing left to cook"),
    effect: (needs) => ({
      needs: { ...needs, food: needs.food - 1, meals: needs.meals + 1 },
      facts: ["cooked a meal"],
    }),
  },
  {
    verb: "EAT",
    target: "low-table",
    minutes: [20, 20],
    hint: "fills you up, and leaves a dirty plate",
    requires: (needs) => (needs.meals >= 1 || needs.fish >= 1 ? null : "nothing cooked yet"),
    effect: (needs) => {
      const fromFish = needs.meals === 0 && needs.fish > 0;
      return {
        needs: {
          ...needs,
          meals: fromFish ? needs.meals : needs.meals - 1,
          fish: fromFish ? needs.fish - 1 : needs.fish,
          hunger: 0,
          dirty: needs.dirty + 1,
        },
        facts: [fromFish ? "ate a fish from the pond" : "ate and left a dirty plate"],
      };
    },
  },
  {
    verb: "WASH UP",
    target: "sink",
    minutes: [15, 15],
    hint: "clears the dirty dishes",
    requires: (needs) => (needs.dirty >= 1 ? null : "nothing to wash"),
    effect: (needs) => ({
      needs: { ...needs, dirty: 0, hygiene: clampAdd(needs.hygiene, 5) },
      facts: ["washed the dishes"],
    }),
  },
  {
    verb: "SIT",
    target: "sofa",
    minutes: [20, 20],
    hint: "rests your legs for a while",
    requires: (needs) => (needs.energy < 95 ? null : "not tired"),
    maxPerDay: 4,
    effect: (needs) => ({
      needs: { ...needs, energy: clampAdd(needs.energy, 10) },
      facts: ["sat down for a while"],
    }),
  },
  {
    verb: "WATCH",
    target: "tv",
    minutes: [30, 120],
    hint: "passes the time and rests you",
    maxPerDay: 2,
    requires: (needs) => (needs.energy < 70 ? null : "not tired"),
    effect: (needs) => ({
      needs: { ...needs, energy: clampAdd(needs.energy, 10) },
      facts: ["watched television"],
    }),
  },

  {
    verb: "FISH",
    target: "pond",
    minutes: [45, 90],
    hint: "might bring back a fish, and it tires you",
    maxPerDay: 3,
    effect: (needs, rng) => {
      const caught = rng() < 0.5;
      return {
        needs: { ...needs, fish: needs.fish + (caught ? 1 : 0), energy: clampAdd(needs.energy, -10) },
        facts: [caught ? "caught a fish" : "caught nothing"],
      };
    },
  },
  {
    verb: "TEND",
    target: "garden",
    minutes: [30, 30],
    hint: "works the beds; three good rounds bring something to pick",
    maxPerDay: 3,
    effect: (needs) => {
      const growth = needs.growth + 1;
      if (growth >= 3) {
        return {
          needs: { ...needs, growth: 0, food: needs.food + 1 },
          facts: ["tended the garden until something was ready to pick"],
        };
      }
      return { needs: { ...needs, growth }, facts: ["tended the garden"] };
    },
  },
];

export const PASS_SPEC: ActionSpec = {
  verb: "PASS",
  target: "door",
  minutes: [0, 0],
  hint: "steps through",
  effect: (needs) => ({ needs: { ...needs }, facts: ["came in from outside"] }),
};

export const CHECK_MAIL_SPEC: ActionSpec = {
  verb: "CHECK MAIL",
  target: "mailbox",
  minutes: [2, 2],
  hint: "a quick look inside the mailbox",
  effect: (needs) => ({ needs, facts: [] }),
};

export const READ_MAIL_SPEC: ActionSpec = {
  verb: "READ MAIL",
  target: "sofa",
  minutes: [5, 10],
  hint: "sits down with the letter you are carrying",
  effect: (needs) => ({ needs, facts: [] }),
};

export const WRITE_LETTER_SPEC: ActionSpec = {
  verb: "WRITE LETTER",
  target: "desk",
  minutes: [20, 40],
  hint: "fills a page and leaves it in the mailbox",
  effect: (needs) => ({ needs, facts: [] }),
};

export const MAIL_ACTIONS: readonly ActionSpec[] = [CHECK_MAIL_SPEC, READ_MAIL_SPEC, WRITE_LETTER_SPEC];

export function specFor(verb: string, target: string): ActionSpec | null {
  if (verb === "PASS" && target === "door") return PASS_SPEC;
  return (
    ACTIONS.find((action) => action.verb === verb && action.target === target) ??
    MAIL_ACTIONS.find((action) => action.verb === verb && action.target === target) ??
    null
  );
}

export function availableActions(needs: Needs): ActionSpec[] {
  return ACTIONS.filter((action) => !action.requires || action.requires(needs) === null);
}

export function availableToday(needs: Needs, usedToday: Readonly<Record<string, number>>): ActionSpec[] {
  return availableActions(needs).filter((action) => {
    const cap = action.maxPerDay;
    if (cap === undefined) return true;
    return (usedToday[action.verb] ?? 0) < cap;
  });
}

export function seededMinutes(spec: ActionSpec, rng: Rng): number {
  const [min, max] = spec.minutes;
  return min + Math.floor(rng() * (max - min + 1));
}

export function isAsleep(verb: string | null): boolean {
  return verb === "SLEEP";
}

export function implementedVerbs(): string[] {
  return [...new Set(ACTIONS.map((action) => action.verb))].sort();
}

export function mailVerbs(): string[] {
  return MAIL_ACTIONS.map((action) => action.verb);
}
