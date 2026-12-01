
export interface RunArgs {
  readonly hours: number | null;
  readonly speed: number;
  readonly clock: "wall" | "fast";
  readonly now: string | null;
  readonly date: string | null;
  readonly seed: number;
  readonly llmUrl: string;
  readonly timeoutMs: number;
  readonly temperature: number;
  readonly maxTokens: number;
  readonly letterTokens: number;
  readonly out: string | null;
  readonly noWait: boolean;
  readonly noLlm: boolean;
  readonly replay: string | null;
  readonly letter: string | null;
  readonly letterFrom: string;
  readonly serve: boolean;
  readonly port: number;
}

export const DEFAULT_LLM_URL = "http://127.0.0.1:8080";

export function parseArgs(argv: readonly string[]): RunArgs {
  const get = (name: string): string | null => {
    const index = argv.indexOf(`--${name}`);
    if (index < 0) return null;
    const value = argv[index + 1];
    return value && !value.startsWith("--") ? value : "";
  };
  const has = (name: string): boolean => argv.includes(`--${name}`);
  const num = (name: string, fallback: number): number => {
    const raw = get(name);
    if (raw === null) return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error(`--${name} must be a number, got "${raw}"`);
    return value;
  };

  const explicitHours = get("hours") !== null;
  const hours = num("hours", 4);
  const speed = num("speed", 60);
  if (explicitHours && hours <= 0) throw new Error("--hours must be > 0");
  if (speed <= 0) throw new Error("--speed must be > 0");

  const explicitSpeed = get("speed") !== null;
  const clockMode: "wall" | "fast" = explicitSpeed || get("clock") === "fast" ? "fast" : "wall";
  const now = get("now");
  if (now !== null && !/^\d{1,2}:\d{2}$/.test(now)) throw new Error(`--now must look like HH:MM, got "${now}"`);
  const date = get("date");
  if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`--date must look like YYYY-MM-DD, got "${date}"`);
  const out = get("out") || null;
  // wall with no --out has no time cap (the app runs until killed); batch keeps 24h.
  const resolvedHours: number | null = explicitHours
    ? hours
    : clockMode === "wall" && out === null
      ? null
      : clockMode === "wall"
        ? 24
        : 4;

  return {
    hours: resolvedHours,
    speed: clockMode === "wall" ? 1 : speed,
    clock: clockMode,
    now: now === "" ? null : now,
    date: date === "" ? null : date,
    seed: num("seed", 1),
    llmUrl: get("llm-url") || process.env.ARIA_LLM_URL || DEFAULT_LLM_URL,
    timeoutMs: num("timeout-ms", 120_000),
    temperature: num("temperature", 0.7),
    maxTokens: num("max-tokens", 96),
    letterTokens: num("letter-tokens", 320),
    out,
    noWait: has("no-wait"),
    noLlm: has("no-llm"),
    replay: get("replay"),
    letter: get("letter"),
    letterFrom: get("letter-from") || "Master",
    serve: has("serve"),
    port: num("port", 4173),
  };
}
