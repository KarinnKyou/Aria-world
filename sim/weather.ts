// Band edges are half-open [from, to); weatherAt and bandOf must read this one table.
const BANDS: ReadonlyArray<{ from: number; to: number; options: readonly string[] }> = [
  { from: 0, to: 300, options: ["a dark, windless night", "a cold, clear night", "a still night, no moon"] },
  { from: 300, to: 480, options: ["a cool mist over the yard", "a clear, pale sky", "a still, damp air"] },
  { from: 480, to: 660, options: ["thin sunlight", "a bright, dry morning", "soft cloud, no wind"] },
  { from: 660, to: 840, options: ["a high, white noon", "warm air and no shade", "a bright, heavy midday"] },
  { from: 840, to: 1080, options: ["a long, warm afternoon", "cloud building in the west", "a dry, still afternoon"] },
  { from: 1080, to: 1260, options: ["a low, orange evening", "cool air after the heat", "a quiet, grey dusk"] },
  { from: 1260, to: 1440, options: ["a dark, windless night", "a cold, clear night", "a still night, no moon"] },
];

function hash(seed: number, band: number): number {
  let value = (seed * 2654435761 + band * 40503) >>> 0;
  value ^= value >>> 13;
  value = (value * 1274126177) >>> 0;
  return value >>> 0;
}

export function weatherAt(minuteOfDay: number, seed: number): string {
  const band = BANDS.findIndex((entry) => minuteOfDay >= entry.from && minuteOfDay < entry.to);
  const index = band < 0 ? 0 : band;
  const options = BANDS[index]!.options;
  return options[hash(seed, index) % options.length]!;
}

export function bandOf(minuteOfDay: number): number {
  const band = BANDS.findIndex((entry) => minuteOfDay >= entry.from && minuteOfDay < entry.to);
  return band < 0 ? 0 : band;
}

const LABELS: ReadonlyArray<[RegExp, string]> = [
  [/night/, "Night"],
  [/mist|damp/, "Mist"],
  [/clear|pale sky/, "Clear"],
  [/still/, "Still"],
  [/sunlight/, "Sun"],
  [/bright|white noon/, "Bright"],
  [/cloud/, "Cloud"],
  [/cool air/, "Cool"],
  [/warm|heat/, "Warm"],
  [/dusk|orange/, "Dusk"],
];

export function weatherLabel(phrase: string): string {
  if (!phrase) return "Quiet";
  for (const [pattern, label] of LABELS) {
    if (pattern.test(phrase)) return label;
  }
  return "Quiet";
}

export function headerWeatherLabel(absoluteMinute: number, seed: number): string {
  const minuteOfDay = absoluteMinute - Math.floor(absoluteMinute / 1440) * 1440;
  return weatherLabel(weatherAt(minuteOfDay, seed));
}
