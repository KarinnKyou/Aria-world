
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_LLM_URL } from "./args";
import { LlamaClient } from "./llm";

const ROUNDS = 3;
const PREFILL_MAX_TOKENS = 1;
const DECODE_MAX_TOKENS = 128;

const FILLER = Array.from({ length: 260 }, (_, index) =>
  `Line ${index + 1}: the homestead ledger records the hour, the weather, what was cooked, ` +
  "what was washed, which bed was made, and how long the walk to the pond took that morning.",
).join(" ");

interface Timing {
  promptN: number;
  promptPerSecond: number;
  predictedN: number;
  predictedPerSecond: number;
  latencyMs: number;
}

interface RunResult {
  round: number;
  prefill: Timing;
  decode: Timing;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function spread(values: readonly number[]): { min: number; max: number; range: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const min = sorted[0]!;
  const max = sorted[sorted.length - 1]!;
  return { min, max, range: max - min };
}

async function probeJson(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return { error: `HTTP ${response.status}` };
    return await response.json();
  } catch (error) {
    return { error: (error as Error).message };
  }
}

function readServerInfo(): unknown {
  const file = join("var", "sim", "server.json");
  if (!existsSync(file)) return { error: "var/sim/server.json missing (run scripts/server-info.ps1)" };
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { error: (error as Error).message };
  }
}

async function main(): Promise<void> {
  const baseUrl = (process.env.ARIA_LLM_URL ?? DEFAULT_LLM_URL).replace(/\/+$/, "");
  const client = new LlamaClient({
    baseUrl,
    timeoutMs: 300_000,
    temperature: 0,
    maxTokens: DECODE_MAX_TOKENS,
  });

  const model = await client.resolveModel();
  mkdirSync(join("var", "sim"), { recursive: true });

  const results: RunResult[] = [];
  for (let round = 1; round <= ROUNDS; round += 1) {
    const nonce = `measurement-${Date.now()}-${round}-${process.hrtime.bigint()}`;
    const prefillResult = await client.chat(
      [
        { role: "system", content: "You compress logs. Reply with one word." },
        { role: "user", content: `${nonce}\n${FILLER}\n\nSummarise the ledger above in one word.` },
      ],
      PREFILL_MAX_TOKENS,
    );
    const decodeResult = await client.chat(
      [
        { role: "system", content: "You are a terse writer." },
        { role: "user", content: "Describe a quiet morning at a homestead in exactly 120 words, plain prose." },
      ],
      DECODE_MAX_TOKENS,
    );
    const prefill: Timing = {
      promptN: prefillResult.timings?.promptN ?? prefillResult.usage?.promptTokens ?? 0,
      promptPerSecond: round3(prefillResult.timings?.promptPerSecond ?? 0),
      predictedN: prefillResult.timings?.predictedN ?? 0,
      predictedPerSecond: round3(prefillResult.timings?.predictedPerSecond ?? 0),
      latencyMs: prefillResult.latencyMs,
    };
    const decode: Timing = {
      promptN: decodeResult.timings?.promptN ?? decodeResult.usage?.promptTokens ?? 0,
      promptPerSecond: round3(decodeResult.timings?.promptPerSecond ?? 0),
      predictedN: decodeResult.timings?.predictedN ?? 0,
      predictedPerSecond: round3(decodeResult.timings?.predictedPerSecond ?? 0),
      latencyMs: decodeResult.latencyMs,
    };
    results.push({ round, prefill, decode });
    console.log(
      `[bench] round ${round}: prefill ${prefill.promptN} tok @ ${prefill.promptPerSecond} tok/s, ` +
        `decode ${decode.predictedN} tok @ ${decode.predictedPerSecond} tok/s, ` +
        `latency ${prefill.latencyMs}/${decode.latencyMs} ms`,
    );
  }

  const prefillValues = results.map((r) => r.prefill.promptPerSecond);
  const decodeValues = results.map((r) => r.decode.predictedPerSecond);

  const modelsRaw = await probeJson(`${baseUrl}/v1/models`);
  const propsRaw = await probeJson(`${baseUrl}/props`);
  const report = {
    measuredAt: new Date().toISOString(),
    baseUrl,
    model,
    rounds: ROUNDS,
    limits: { prefillMaxTokens: PREFILL_MAX_TOKENS, decodeMaxTokens: DECODE_MAX_TOKENS },
    prefill: {
      values: prefillValues,
      median: round3(median(prefillValues)),
      min: round3(spread(prefillValues).min),
      max: round3(spread(prefillValues).max),
      range: round3(spread(prefillValues).range),
      unit: "prompt tok/s",
    },
    decode: {
      values: decodeValues,
      median: round3(median(decodeValues)),
      min: round3(spread(decodeValues).min),
      max: round3(spread(decodeValues).max),
      range: round3(spread(decodeValues).range),
      unit: "predicted tok/s",
    },
    runs: results,
    server: readServerInfo(),
    modelsRaw: modelsRaw,
    propsRaw: propsRaw,
    modelMeta: {
      n_ctx: (modelsRaw as { data?: Array<{ meta?: { n_ctx?: number } }> }).data?.[0]?.meta?.n_ctx ?? null,
      n_params: (modelsRaw as { data?: Array<{ meta?: { n_params?: number } }> }).data?.[0]?.meta?.n_params ?? null,
      quantization_level:
        (modelsRaw as { data?: Array<{ details?: { quantization_level?: string } }> }).data?.[0]?.details
          ?.quantization_level || null,
      model_ftype: (propsRaw as { model_ftype?: string }).model_ftype ?? null,
      total_slots: (propsRaw as { total_slots?: number }).total_slots ?? null,
      build_info: (propsRaw as { build_info?: string }).build_info ?? null,
    },
    note:
      "decode < 10 tok/s means a day cannot be simulated with model calls; report before designing further.",
  };

  const file = join("var", "sim", "bench.json");
  writeFileSync(file, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`[bench] prefill median ${report.prefill.median} tok/s (range ${report.prefill.range})`);
  console.log(`[bench] decode  median ${report.decode.median} tok/s (range ${report.decode.range})`);
  console.log(`[bench] written to ${file}`);
  if (report.decode.median < 10) {
    console.error("[bench] decode below 10 tok/s: stop and report before designing the call budget");
    process.exit(2);
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

void main().catch((error) => {
  console.error("[bench] failed:", error);
  process.exit(1);
});
