import type { Polarity } from "@fluxiq/contracts/connections";
import { normalizeText, tokenizeText } from "./normalize.ts";

export interface NegationAnalysis {
  readonly polarity: Polarity;
  readonly negated: boolean;
  readonly cues: readonly string[];
  readonly negatedTokenIndices: readonly number[];
}

const CLAUSE_SPLIT_PATTERN = /[,;.!?:]+/;

const CLAUSE_BREAKER_TOKENS = new Set<string>([
  "although",
  "and",
  "but",
  "except",
  "however",
  "otherwise",
  "though",
  "yet"
]);

const SCOPE_NEGATION_TRIGGERS = new Set<string>([
  "avoid",
  "cannot",
  "cant",
  "neither",
  "never",
  "no",
  "none",
  "nor",
  "not",
  "unable",
  "without",
  "zero"
]);

const NEGATIVE_PHRASES: readonly (readonly string[])[] = [
  ["out", "of", "stock"],
  ["sold", "out"],
  ["not", "available"],
  ["no", "longer", "available"],
  ["not", "in", "stock"],
  ["not", "found"],
  ["not", "allowed"],
  ["not", "valid"],
  ["not", "enabled"],
  ["not", "permitted"],
  ["no", "items"],
  ["no", "results"],
  ["no", "matches"],
  ["no", "records"],
  ["no", "stock"],
  ["zero", "stock"],
  ["currently", "unavailable"],
  ["temporarily", "unavailable"],
  ["access", "denied"],
  ["permission", "denied"]
];

const POSITIVE_PHRASES: readonly (readonly string[])[] = [
  ["in", "stock"],
  ["available", "now"],
  ["ready", "to", "ship"],
  ["order", "confirmed"],
  ["payment", "confirmed"],
  ["purchase", "complete"],
  ["successfully", "submitted"],
  ["completed", "successfully"]
];

const INHERENT_NEGATIVE_TOKENS = new Set<string>([
  "absent",
  "blocked",
  "cancelled",
  "canceled",
  "closed",
  "denied",
  "depleted",
  "disabled",
  "discontinued",
  "empty",
  "error",
  "exhausted",
  "expired",
  "fail",
  "failed",
  "fault",
  "forbidden",
  "inactive",
  "invalid",
  "locked",
  "missing",
  "offline",
  "prohibited",
  "refused",
  "rejected",
  "restricted",
  "revoked",
  "suspended",
  "unavailable"
]);

const POSITIVE_TOKENS = new Set<string>([
  "accepted",
  "active",
  "allowed",
  "approved",
  "available",
  "completed",
  "confirmed",
  "enabled",
  "ok",
  "open",
  "permitted",
  "ready",
  "succeeded",
  "success",
  "valid",
  "verified",
  "yes"
]);

const NON_NEGATIVE_UN_TOKENS = new Set<string>([
  "unbox",
  "uncle",
  "under",
  "unfold",
  "uniform",
  "unify",
  "union",
  "unique",
  "unit",
  "united",
  "units",
  "universal",
  "universe",
  "unless",
  "unlimited",
  "unpack",
  "until",
  "unveil"
]);

const UN_PREFIX_PATTERN = /^un[a-z]{4,}$/;

function containsPhrase(tokens: readonly string[], phrase: readonly string[]): boolean {
  if (phrase.length === 0 || phrase.length > tokens.length) return false;
  const maxStart = tokens.length - phrase.length;
  for (let start = 0; start <= maxStart; start += 1) {
    let matched = true;
    for (let offset = 0; offset < phrase.length; offset += 1) {
      if (tokens[start + offset] !== phrase[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function isUnPrefixNegation(token: string): boolean {
  return UN_PREFIX_PATTERN.test(token) && !NON_NEGATIVE_UN_TOKENS.has(token);
}

/** Inverts a polarity value when modified by an external negation scope. */
export function flipPolarity(polarity: Polarity): Polarity {
  if (polarity === "positive") return "negative";
  if (polarity === "negative") return "positive";
  return "negative";
}

/**
 * Computes token indices that fall under a preceding negation trigger within the same clause.
 * Clause boundaries (punctuation and contrastive conjunctions) reset active negation scope.
 */
export function findNegatedTokenIndices(text: string): ReadonlySet<number> {
  const normalized = normalizeText(text);
  const negatedIndices = new Set<number>();
  if (normalized.length === 0) return negatedIndices;

  const clauses = normalized.split(CLAUSE_SPLIT_PATTERN);
  let globalIndex = 0;

  for (const clause of clauses) {
    const clauseTokens = tokenizeText(clause);
    let inNegationScope = false;

    for (const token of clauseTokens) {
      if (CLAUSE_BREAKER_TOKENS.has(token)) {
        inNegationScope = false;
        globalIndex += 1;
        continue;
      }

      if (SCOPE_NEGATION_TRIGGERS.has(token)) {
        inNegationScope = true;
        globalIndex += 1;
        continue;
      }

      if (inNegationScope) {
        negatedIndices.add(globalIndex);
      }

      globalIndex += 1;
    }
  }

  return negatedIndices;
}

/** Analyses negation cues, negated token spans, and overall text polarity deterministically. */
export function analyzeNegation(text: string): NegationAnalysis {
  const tokens = tokenizeText(text);
  if (tokens.length === 0) {
    return {
      polarity: "neutral",
      negated: false,
      cues: [],
      negatedTokenIndices: []
    };
  }

  const negatedIndexSet = findNegatedTokenIndices(text);
  const cues: string[] = [];
  const seenCues = new Set<string>();

  const addCue = (cue: string): void => {
    if (!seenCues.has(cue)) {
      seenCues.add(cue);
      cues.push(cue);
    }
  };

  for (const phrase of NEGATIVE_PHRASES) {
    if (containsPhrase(tokens, phrase)) {
      addCue(phrase.join(" "));
    }
  }

  for (const token of tokens) {
    if (SCOPE_NEGATION_TRIGGERS.has(token) || INHERENT_NEGATIVE_TOKENS.has(token)) {
      addCue(token);
    } else if (isUnPrefixNegation(token)) {
      addCue(`un-prefix:${token}`);
    }
  }

  if (cues.length > 0) {
    return {
      polarity: "negative",
      negated: true,
      cues,
      negatedTokenIndices: [...negatedIndexSet].sort((left, right) => left - right)
    };
  }

  for (const phrase of POSITIVE_PHRASES) {
    if (containsPhrase(tokens, phrase)) {
      addCue(phrase.join(" "));
    }
  }

  for (const token of tokens) {
    if (POSITIVE_TOKENS.has(token)) {
      addCue(token);
    }
  }

  return {
    polarity: cues.length > 0 ? "positive" : "neutral",
    negated: false,
    cues,
    negatedTokenIndices: []
  };
}

/** Detects deterministic polarity (`"positive" | "negative" | "neutral"`) for text. */
export function detectPolarity(text: string): Polarity {
  return analyzeNegation(text).polarity;
}
