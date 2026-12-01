
import { findBannedIn } from "./banned";
import type { ChatMessage, LlamaClient } from "./llm";
import { LlmUnavailable } from "./llm";
import type { JournalEntry } from "./journal";
import { sample } from "./journal";
import { phraseFor } from "./decide";

export const DIARY_SYSTEM =
  "You are Aria. Write a few lines in your diary about today. " +
  "This is your own diary. Write it for yourself; no one is grading it. " +
  "First person, past tense, calm and concrete. Between eight and twelve sentences — count them and stop at twelve. " +
  "Never mention clock times. No headings, no lists, no greetings, no exclamation marks. " +
  "Most sentences say what you did; at least one says how the day felt rather than what happened. " +
  "Use only what is written below; do not invent people, places or events. " +
  "Answer in English, plain prose.";

export const DIARY_SAMPLE = 14;

export function narrativeFacts(facts: readonly string[]): string[] {
  return facts.filter((fact) => !/\b\d+\s*(→|->)\s*\d+\b/.test(fact));
}

export function composeDiaryMessages(
  entries: readonly JournalEntry[],
  weather: readonly string[],
  retryReason?: string,
): ChatMessage[] {
  const lines = entries.map((entry) => {
    const facts = narrativeFacts(entry.facts);
    return `- ${phraseFor(entry.verb)}: ${facts.length > 0 ? facts.join("; ") : "nothing to note"}`;
  });
  const weatherLine = weather.length > 0 ? `The weather changed: ${weather.join(", then ")}.` : "";
  const user = ["Today, in order:", ...lines, weatherLine, "Write the entry now."]
    .filter((line) => line.length > 0)
    .join("\n");
  const messages: ChatMessage[] = [
    { role: "system", content: DIARY_SYSTEM },
    { role: "user", content: user },
  ];
  if (retryReason) messages.push({ role: "user", content: retryReason });
  return messages;
}

export function countSentences(text: string): number {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0).length;
}

export interface DiaryIssues {
  readonly sentences: number;
  readonly hasClockTime: boolean;
  readonly banned: string[];
  readonly reflective: boolean;
}

export function inspectDiary(text: string, objectLabels: readonly string[]): DiaryIssues {
  const sentences = countSentences(text);
  const hasClockTime = /\d{1,2}:\d{2}/.test(text);
  const banned = findBannedIn([text]);
  const reflective = text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .some((sentence) => {
      const lower = sentence.toLowerCase();
      return !objectLabels.some((label) => lower.includes(label.toLowerCase())) && !/^(then|after that|next)\b/i.test(sentence);
    });
  return { sentences, hasClockTime, banned, reflective };
}

export interface DiaryResult {
  readonly text: string;
  readonly ok: boolean;
  readonly degraded: boolean;
  readonly issues: DiaryIssues;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly latencyMs: number;
  readonly attempts: number;
  readonly error?: string;
}

export function degradedDiary(entries: readonly JournalEntry[]): string {
  if (entries.length === 0) return "The day passed without much to write down. I stayed close to the house. It was quiet.";
  const kinds = [...new Set(entries.map((entry) => phraseFor(entry.verb)))].join(", ");
  return (
    `I spent the day on a few familiar things: ${kinds}. ` +
    "It did not amount to much, but it was mine. " +
    "The house was quiet when I finished. " +
    "I did not go far from it. " +
    "Nothing unusual happened. " +
    "The light moved across the floor and then it was dark. " +
    "I was tired by the end. " +
    "It was a day like the others."
  );
}

export async function writeDiary(
  llm: LlamaClient | null,
  entries: readonly JournalEntry[],
  weather: readonly string[],
  options: { maxTokens: number; objectLabels: readonly string[] },
): Promise<DiaryResult> {
  const picked = sample(entries, DIARY_SAMPLE);
  if (!llm) {
    const text = degradedDiary(picked);
    return {
      text,
      ok: false,
      degraded: true,
      issues: inspectDiary(text, options.objectLabels),
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: 0,
      attempts: 0,
      error: "no model",
    };
  }

  let lastText = "";
  let lastIssues = inspectDiary("", options.objectLabels);
  let retryNote: string | undefined;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const result = await llm.chat(composeDiaryMessages(picked, weather, retryNote), options.maxTokens);
      lastText = result.text.trim();
      lastIssues = inspectDiary(lastText, options.objectLabels);
      const clean =
        lastIssues.sentences >= 8 && lastIssues.sentences <= 12 && !lastIssues.hasClockTime && lastIssues.banned.length === 0;
      if (!clean) {
        retryNote =
          lastIssues.sentences > 12
            ? `That was ${lastIssues.sentences} sentences. Write between eight and twelve, no more.`
            : lastIssues.sentences < 8
              ? `That was ${lastIssues.sentences} sentences. Write between eight and twelve, a little more.`
              : "Do not use clock times. Write between eight and twelve sentences.";
      }
      if (clean) {
        return {
          text: lastText,
          ok: true,
          degraded: false,
          issues: lastIssues,
          promptTokens: result.usage?.promptTokens ?? 0,
          completionTokens: result.usage?.completionTokens ?? 0,
          latencyMs: result.latencyMs,
          attempts: attempt,
        };
      }
    } catch (error) {
      if (error instanceof LlmUnavailable) {
        const text = degradedDiary(picked);
        return {
          text,
          ok: false,
          degraded: true,
          issues: inspectDiary(text, options.objectLabels),
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 0,
          attempts: attempt,
          error: (error as Error).message,
        };
      }
      return {
        text: degradedDiary(picked),
        ok: false,
        degraded: false,
        issues: inspectDiary(degradedDiary(picked), options.objectLabels),
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: 0,
        attempts: attempt,
        error: (error as Error).message,
      };
    }
  }

  return {
    text: lastText || degradedDiary(picked),
    ok: false,
    degraded: false,
    issues: lastIssues,
    promptTokens: 0,
    completionTokens: 0,
    latencyMs: 0,
    attempts: 3,
    error: "diary did not pass inspection",
  };
}
