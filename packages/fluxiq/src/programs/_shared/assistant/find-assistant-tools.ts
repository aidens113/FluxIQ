import type { AssistantToolEntry } from "@fluxiq/contracts/program-api-inputs";
import { MODEL_VIEW_ALLOWANCE_TOKENS, MODEL_VIEW_LEFT_OUT_SAID_TOKENS, modelViewFirst, modelViewLeftOutSaid } from "../../../runtime/model-presentation/index.ts";

// Words that say nothing about which tool is meant.
const STOP_WORDS: ReadonlySet<string> = new Set(["a", "an", "the", "to", "of", "for", "my", "me", "i", "this", "that", "these", "those", "in", "on", "and", "or", "please", "all", "it", "its", "with", "from", "by", "is", "are", "what", "which", "can", "you"]);

const PHRASE_WORD = 3;
const SUMMARY_WORD = 2;
const NAME_WORD = 1;
const WHOLE_PHRASE = 5;

/**
 * The tools whose phrases, summary or endpoint name share words with `query`,
 * best first: a whole phrase found in the query scores 5, a query word in a
 * phrase 3, in the summary 2, in the endpoint name 1. Ties go by name. Words
 * are compared lowercased with a plural `s` dropped. No model is involved,
 * so the same query over the same tools always returns the same list.
 */
export function findAssistantTools<T extends AssistantToolEntry>(tools: readonly T[], query: string, limit?: number): T[] {
  return findAssistantToolsView(tools, query, limit).tools;
}

/**
 * `findAssistantTools` with what it left out. A caller that names no `limit` gets every
 * match, best first, while they fit the model-view allowance
 * (`runtime/model-presentation/view-allowance.ts`); past it the best matches that fit, and `note`
 * says in words how many were left out and how to see them (ask again with fewer words).
 */
export function findAssistantToolsView<T extends AssistantToolEntry>(tools: readonly T[], query: string, limit?: number): { tools: T[]; leftOut: number; note?: string } {
  const words = new Set(wordsOf(query));
  if (words.size === 0) return { tools: [], leftOut: 0 };
  const spoken = ` ${wordsOf(query, false).join(" ")} `;
  const scored: Array<{ tool: T; score: number }> = [];
  for (const tool of tools) {
    const score = scoreOf(tool, words, spoken);
    if (score > 0) scored.push({ tool, score });
  }
  scored.sort((a, b) => b.score - a.score || (a.tool.name < b.tool.name ? -1 : a.tool.name > b.tool.name ? 1 : 0));
  const matches = scored.map((item) => item.tool);
  if (limit !== undefined) return { tools: matches.slice(0, Math.max(0, limit)), leftOut: Math.max(0, matches.length - Math.max(0, limit)) };
  const { shown, leftOut } = modelViewFirst(matches, MODEL_VIEW_ALLOWANCE_TOKENS - MODEL_VIEW_LEFT_OUT_SAID_TOKENS);
  return { tools: shown, leftOut, ...(leftOut ? { note: modelViewLeftOutSaid(leftOut, "matching tools", "Ask again with fewer or more specific words to see them.") } : {}) };
}

function scoreOf(tool: AssistantToolEntry, words: ReadonlySet<string>, spoken: string): number {
  const phraseWords = new Set(tool.phrases.flatMap((phrase) => wordsOf(phrase)));
  const summaryWords = new Set(wordsOf(tool.summary));
  const nameWords = new Set(wordsOf(tool.endpoint));
  let score = 0;
  for (const word of words) {
    if (phraseWords.has(word)) score += PHRASE_WORD;
    if (summaryWords.has(word)) score += SUMMARY_WORD;
    if (nameWords.has(word)) score += NAME_WORD;
  }
  for (const phrase of tool.phrases) {
    const said = wordsOf(phrase, false).join(" ");
    if (said && spoken.includes(` ${said} `)) score += WHOLE_PHRASE;
  }
  return score;
}

// Lowercased words; `significant` drops stop words and a plural `s`.
function wordsOf(text: string, significant = true): string[] {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!significant) return words;
  return words.filter((word) => !STOP_WORDS.has(word)).map(singular);
}

function singular(word: string): string {
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}
