import type { ConceptLexiconEntry, KnowledgeFact } from "../../../packages/contracts/src/connections.ts";

/**
 * Single-word web/browser/DOM/UI-toolkit terms banned from FluxIQ Core's
 * domain-neutral Global Model (`web-vocabulary` compliance + strict neutrality).
 */
export const BANNED_SINGLE_DOMAIN_WORDS: readonly string[] = [
  "aria",
  "autocomplete",
  "bookmark",
  "browser",
  "click",
  "cookie",
  "css",
  "dom",
  "ecmascript",
  "favicon",
  "href",
  "html",
  "http",
  "https",
  "hyperlink",
  "iframe",
  "javascript",
  "page",
  "scroll",
  "selector",
  "site",
  "stylesheet",
  "tab",
  "testid",
  "uri",
  "url",
  "viewport",
  "web",
  "webapi",
  "webapp",
  "webapplication",
  "webcontent",
  "webfeed",
  "webpage",
  "website",
  "xhtml",
  "xpath"
] as const;

/** Multi-word web/browser/DOM phrases banned from domain-neutral Core knowledge. */
export const BANNED_MULTI_WORD_DOMAIN_PHRASES: readonly (readonly string[])[] = [
  ["accessible", "name"],
  ["class", "name"],
  ["i", "frame"],
  ["implicit", "role"],
  ["inner", "html"],
  ["inner", "text"],
  ["input", "type"],
  ["outer", "html"],
  ["query", "selector"],
  ["shadow", "root"],
  ["tag", "name"],
  ["test", "id"],
  ["text", "content"],
  ["user", "agent"],
  ["visible", "text"],
  ["web", "page"],
  ["web", "site"],
  ["x", "path"]
] as const;

const BANNED_SINGLE_WORD_SET: ReadonlySet<string> = new Set(BANNED_SINGLE_DOMAIN_WORDS);

function matchesWord(word: string, banned: string): boolean {
  return word === banned || word === `${banned}s` || word === `${banned}es`;
}

/**
 * Splits camelCase, PascalCase, acronyms, snake_case, kebab-case, and whitespace
 * into lowercase lexical words.
 */
export function splitIdentifierWords(text: string): readonly string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .flatMap((part) => (part.length > 0 ? [part.toLowerCase()] : []));
}

/** Returns all banned web/browser/DOM terms detected in `text` (sorted, deduplicated). */
export function findBannedDomainTerms(text: string): readonly string[] {
  const words = splitIdentifierWords(text);
  if (words.length === 0) return [];

  const found = new Set<string>();

  for (const word of words) {
    if (BANNED_SINGLE_WORD_SET.has(word)) {
      found.add(word);
      continue;
    }
    for (const banned of BANNED_SINGLE_DOMAIN_WORDS) {
      if (matchesWord(word, banned)) {
        found.add(banned);
        break;
      }
    }
  }

  for (const phrase of BANNED_MULTI_WORD_DOMAIN_PHRASES) {
    for (let start = 0; start + phrase.length <= words.length; start += 1) {
      let matched = true;
      for (let offset = 0; offset < phrase.length; offset += 1) {
        const currentWord = words[start + offset];
        const targetWord = phrase[offset];
        if (currentWord === undefined || targetWord === undefined || !matchesWord(currentWord, targetWord)) {
          matched = false;
          break;
        }
      }
      if (matched) {
        found.add(phrase.join(" "));
        break;
      }
    }
  }

  return [...found].sort();
}

/** Returns `true` when `text` contains zero banned web/browser/DOM terms. */
export function isDomainNeutralText(text: string): boolean {
  return findBannedDomainTerms(text).length === 0;
}

/** Checks that a `KnowledgeFact`'s ID, predicate, and literal string arguments are domain-neutral. */
export function isDomainNeutralFact(fact: KnowledgeFact): boolean {
  if (!isDomainNeutralText(fact.id) || !isDomainNeutralText(fact.predicate)) {
    return false;
  }
  for (const arg of fact.args) {
    if (arg.kind === "literal" && typeof arg.value === "string" && !isDomainNeutralText(arg.value)) {
      return false;
    }
  }
  return true;
}

export type FilteredFactsResult = {
  readonly kept: readonly KnowledgeFact[];
  readonly droppedCount: number;
};

/** Filters out any `KnowledgeFact` referencing web/browser/DOM vocabulary. */
export function filterDomainNeutralFacts(facts: readonly KnowledgeFact[]): FilteredFactsResult {
  const kept: KnowledgeFact[] = [];
  let droppedCount = 0;

  for (const fact of facts) {
    if (isDomainNeutralFact(fact)) {
      kept.push(fact);
    } else {
      droppedCount += 1;
    }
  }

  return { kept, droppedCount };
}

/**
 * Strips web/browser/DOM phrases from a `ConceptLexiconEntry`.
 * Returns `undefined` if the entry's concept/id is non-neutral or no neutral surface forms remain.
 */
export function sanitizeDomainNeutralLexiconEntry(
  entry: ConceptLexiconEntry
): { readonly entry?: ConceptLexiconEntry; readonly droppedPhrases: number } {
  if (!isDomainNeutralText(entry.id) || !isDomainNeutralText(entry.concept)) {
    return {
      droppedPhrases: entry.surfaceForms.length + (entry.synonyms?.length ?? 0)
    };
  }

  let droppedPhrases = 0;
  const surfaceForms: string[] = [];
  for (const form of entry.surfaceForms) {
    if (isDomainNeutralText(form)) {
      surfaceForms.push(form);
    } else {
      droppedPhrases += 1;
    }
  }

  if (surfaceForms.length === 0) {
    return { droppedPhrases: droppedPhrases + (entry.synonyms?.length ?? 0) };
  }

  const synonyms: string[] = [];
  if (entry.synonyms !== undefined) {
    for (const synonym of entry.synonyms) {
      if (isDomainNeutralText(synonym)) {
        synonyms.push(synonym);
      } else {
        droppedPhrases += 1;
      }
    }
  }

  const negatesConcepts: string[] = [];
  if (entry.negatesConcepts !== undefined) {
    for (const concept of entry.negatesConcepts) {
      if (isDomainNeutralText(concept)) {
        negatesConcepts.push(concept);
      }
    }
  }

  const sanitized: ConceptLexiconEntry = {
    id: entry.id,
    concept: entry.concept,
    surfaceForms,
    polarity: entry.polarity,
    ...(entry.partOfSpeech !== undefined ? { partOfSpeech: entry.partOfSpeech } : {}),
    layer: entry.layer,
    evidenceGrade: entry.evidenceGrade,
    ...(entry.matchWeight !== undefined ? { matchWeight: entry.matchWeight } : {}),
    ...(negatesConcepts.length > 0 ? { negatesConcepts } : {}),
    ...(synonyms.length > 0 ? { synonyms } : {}),
    ...(entry.source !== undefined ? { source: entry.source } : {}),
    ...(entry.license !== undefined ? { license: entry.license } : {})
  };

  return { entry: sanitized, droppedPhrases };
}

export type FilteredLexiconResult = {
  readonly kept: readonly ConceptLexiconEntry[];
  readonly droppedEntries: number;
  readonly droppedPhrases: number;
};

/** Filters and sanitizes a lexicon list so zero web/browser/DOM terms remain. */
export function filterDomainNeutralLexicon(
  entries: readonly ConceptLexiconEntry[]
): FilteredLexiconResult {
  const kept: ConceptLexiconEntry[] = [];
  let droppedEntries = 0;
  let droppedPhrases = 0;

  for (const entry of entries) {
    const result = sanitizeDomainNeutralLexiconEntry(entry);
    droppedPhrases += result.droppedPhrases;
    if (result.entry !== undefined) {
      kept.push(result.entry);
    } else {
      droppedEntries += 1;
    }
  }

  return { kept, droppedEntries, droppedPhrases };
}
