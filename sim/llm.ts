
export interface LlmUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export interface LlmTimings {
  readonly promptN: number;
  readonly promptPerSecond: number;
  readonly predictedN: number;
  readonly predictedPerSecond: number;
}

export interface LlmResult {
  readonly text: string;
  readonly usage: LlmUsage | null;
  readonly timings: LlmTimings | null;
  readonly latencyMs: number;
}

export interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface LlmOptions {
  readonly baseUrl: string;
  readonly model?: string;
  readonly timeoutMs: number;
  readonly temperature: number;
  readonly maxTokens: number;
  readonly seed?: number;
}

export class LlmUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmUnavailable";
  }
}

export function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, "");
}

export class LlamaClient {
  private modelId: string;

  constructor(private readonly opts: LlmOptions) {
    this.modelId = opts.model ?? "";
  }

  get baseUrl(): string {
    return normalizeBaseUrl(this.opts.baseUrl);
  }

  async resolveModel(): Promise<string> {
    if (this.modelId) return this.modelId;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}/v1/models`, { signal: controller.signal });
      if (!response.ok) throw new LlmUnavailable(`GET /v1/models -> ${response.status}`);
      const payload = (await response.json()) as { data?: Array<{ id?: string }>; models?: Array<{ model?: string; name?: string }> };
      const id = payload.data?.[0]?.id ?? payload.models?.[0]?.model ?? payload.models?.[0]?.name;
      if (!id) throw new LlmUnavailable("no model id in /v1/models");
      this.modelId = id;
      return id;
    } catch (error) {
      if (error instanceof LlmUnavailable) throw error;
      throw new LlmUnavailable(`GET /v1/models failed: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async chat(messages: readonly ChatMessage[], maxTokens?: number): Promise<LlmResult> {
    const model = await this.resolveModel();
    const started = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages,
          stream: false,
          temperature: this.opts.temperature,
          max_tokens: maxTokens ?? this.opts.maxTokens,
          ...(this.opts.seed === undefined ? {} : { seed: this.opts.seed }),
          chat_template_kwargs: { enable_thinking: false },
        }),
      });
      const latencyMs = Math.round(performance.now() - started);
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new LlmUnavailable(`POST /v1/chat/completions -> ${response.status} ${body.slice(0, 120)}`);
      }
      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        timings?: Record<string, number>;
      };
      const text = payload.choices?.[0]?.message?.content ?? "";
      const usage = payload.usage
        ? {
            promptTokens: payload.usage.prompt_tokens ?? 0,
            completionTokens: payload.usage.completion_tokens ?? 0,
          }
        : null;
      const timings = payload.timings
        ? {
            promptN: payload.timings.prompt_n ?? 0,
            promptPerSecond: payload.timings.prompt_per_second ?? 0,
            predictedN: payload.timings.predicted_n ?? 0,
            predictedPerSecond: payload.timings.predicted_per_second ?? 0,
          }
        : null;
      return { text, usage, timings, latencyMs };
    } catch (error) {
      if (error instanceof LlmUnavailable) throw error;
      const message = (error as Error).name === "AbortError"
        ? `timeout after ${this.opts.timeoutMs}ms`
        : (error as Error).message;
      throw new LlmUnavailable(`POST /v1/chat/completions failed: ${message}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
