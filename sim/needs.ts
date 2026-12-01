
export interface Needs {
  hunger: number;
  energy: number;
  hygiene: number;
  food: number;
  meals: number;
  dirty: number;
  growth: number;
  fish: number;
}

export const INITIAL_NEEDS: Needs = {
  hunger: 25,
  energy: 65,
  hygiene: 60,
  food: 2,
  meals: 0,
  dirty: 0,
  growth: 0,
  fish: 0,
};

export const DRIFT = {
  hungerPerHour: 8,
  energyPerHourAwake: -5,
  hygienePerHour: -4,
  energyPerHourAsleep: 14,
} as const;

export const HARD_NEED = {
  hungerAtLeast: 80,
  energyAtMost: 15,
  hygieneAtMost: 20,
} as const;

export type NeedKey = keyof Needs;

export function clamp(value: number): number {
  return Math.max(0, Math.min(100, value));
}

export function cloneNeeds(needs: Needs): Needs {
  return { ...needs };
}

export function drift(needs: Needs, fractionsOfHour: number, asleep: boolean): Needs {
  const next = cloneNeeds(needs);
  next.hunger = clamp(next.hunger + DRIFT.hungerPerHour * fractionsOfHour);
  const energyRate = asleep ? DRIFT.energyPerHourAsleep : DRIFT.energyPerHourAwake;
  next.energy = clamp(next.energy + energyRate * fractionsOfHour);
  next.hygiene = clamp(next.hygiene + DRIFT.hygienePerHour * fractionsOfHour);
  return next;
}

export function hardNeed(needs: Needs): string | null {
  if (needs.hunger >= HARD_NEED.hungerAtLeast) return "very hungry";
  if (needs.energy <= HARD_NEED.energyAtMost) return "exhausted";
  if (needs.hygiene <= HARD_NEED.hygieneAtMost) return "uncomfortably dirty";
  return null;
}

export function describeNeeds(needs: Needs): string {
  const hunger =
    needs.hunger >= 80 ? "very hungry" : needs.hunger >= 55 ? "hungry" : needs.hunger >= 30 ? "a little hungry" : "not hungry";
  const energy =
    needs.energy <= 15 ? "exhausted" : needs.energy <= 35 ? "tired" : needs.energy <= 60 ? "a bit low" : "rested";
  const hygiene =
    needs.hygiene <= 20 ? "uncomfortably dirty" : needs.hygiene <= 40 ? "a little grubby" : "clean";

  const parts: string[] = [`you are ${hunger}`, energy, hygiene];
  const notes: string[] = [];
  if (needs.food > 0 && needs.meals === 0) notes.push("there are ingredients in the kitchen");
  if (needs.meals > 0) notes.push("a cooked meal is waiting");
  if (needs.fish > 0) notes.push("there is fish from the pond");
  if (needs.dirty > 0) notes.push("the dishes are piling up");
  const body = `${parts[0]}, ${parts[1]} and ${parts[2]}`;
  return notes.length > 0 ? `${body}. ${notes.join("; ")}` : body;
}

export function snapshot(needs: Needs): Record<NeedKey, number> {
  return {
    hunger: Math.round(needs.hunger),
    energy: Math.round(needs.energy),
    hygiene: Math.round(needs.hygiene),
    food: needs.food,
    meals: needs.meals,
    dirty: needs.dirty,
    growth: needs.growth,
    fish: needs.fish,
  };
}

export function diffFacts(before: Needs, after: Needs): string[] {
  const facts: string[] = [];
  const named: Array<[NeedKey, string, string]> = [
    ["hunger", "hunger", ""],
    ["energy", "energy", ""],
    ["hygiene", "hygiene", ""],
    ["food", "ingredients", ""],
    ["meals", "meals", ""],
    ["dirty", "dirty dishes", ""],
    ["growth", "garden growth", ""],
    ["fish", "fish", ""],
  ];
  for (const [key, label, suffix] of named) {
    const from = Math.round(before[key]);
    const to = Math.round(after[key]);
    if (from !== to) facts.push(`${label} ${from} → ${to}${suffix}`);
  }
  return facts;
}
