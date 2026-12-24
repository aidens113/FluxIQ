import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { conceptLexiconEntrySchema, knowledgeFactSchema } from "../../../packages/contracts/src/connections.ts";
import type { ConceptLexiconEntry, KnowledgeFact, KnowledgeLayer } from "../../../packages/contracts/src/connections.ts";
import { filterDomainNeutralFacts, filterDomainNeutralLexicon, splitIdentifierWords } from "../dataset-assembly/index.ts";

/** Official ISO 4217 List One published by SIX, its appointed maintenance agency. */
export const ISO_4217_LIST_ONE_URL = "https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml" as const;
export const ISO_4217_LIST_ONE_SOURCE = "iso-4217-six-list-one" as const;
export const ISO_4217_LIST_ONE_LICENSE = "SIX official ISO 4217 List One; code list published online free of charge" as const;

export type Iso4217CurrencyEntry = {
  readonly countryName: string;
  readonly currencyName: string;
  readonly alphabeticCode: string;
  readonly numericCode: string;
  readonly minorUnit: string;
  readonly isFund: boolean;
};

export type Iso4217BuildOptions = {
  readonly layer?: KnowledgeLayer;
  /** Normalized country names mapped to ISO 3166 country nodes from the offline subset. */
  readonly countryNodeByName?: ReadonlyMap<string, string>;
};
export type Iso4217BuildResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: {
    readonly published?: string;
    readonly entries: number;
    readonly countries: number;
    readonly codes: number;
    readonly fundCodes: number;
    readonly facts: number;
    readonly lexiconEntries: number;
  };
};
export type FetchIso4217Options = {
  readonly url?: string;
  readonly cacheDir?: string;
  readonly forceRefresh?: boolean;
  readonly fetchImpl?: typeof fetch;
};

function isMissingFileError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/giu, (_match, digits: string) => String.fromCodePoint(Number.parseInt(digits, 16)))
    .replace(/&#([0-9]+);/gu, (_match, digits: string) => String.fromCodePoint(Number.parseInt(digits, 10)))
    .replace(/&quot;/gu, "\"")
    .replace(/&apos;/gu, "'")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&");
}

function readXmlTag(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "u").exec(xml);
  const value = match?.[1];
  if (value === undefined) return undefined;
  return decodeXml(value.replace(/<[^>]*>/gu, "").trim());
}

function hasXmlAttribute(xml: string, tag: string, attribute: string): boolean {
  const match = new RegExp(`<${tag}\\b([^>]*)>`, "u").exec(xml);
  return match?.[1] !== undefined && new RegExp(`(?:^|\\s)${attribute}\\s*=\\s*(["'])true\\1`, "iu").test(match[1]);
}

function canonicalCountry(name: string): string {
  const ascii = name.normalize("NFKD").replace(/[\u0300-\u036f]/gu, "");
  const words = splitIdentifierWords(ascii);
  return words.join("_");
}

/** Produces the stable join key used when ISO 4217 rows attach to ISO 3166 country nodes. */
export function normalizeIsoCountryName(name: string): string {
  return canonicalCountry(name);
}

function stableId(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function parseMinorUnit(value: string): string | number {
  return /^\d+$/u.test(value) ? Number(value) : value;
}

/** Parses only the normalized current-code fields from SIX's official List One XML. */
export function parseIso4217ListOneXml(xml: string): { readonly entries: readonly Iso4217CurrencyEntry[]; readonly published?: string } {
  const published = /<ISO_4217\b[^>]*\bPblshd="([^"]+)"/u.exec(xml)?.[1];
  const entries: Iso4217CurrencyEntry[] = [];
  for (const match of xml.matchAll(/<CcyNtry>([\s\S]*?)<\/CcyNtry>/gu)) {
    const row = match[1];
    if (row === undefined) continue;
    const countryName = readXmlTag(row, "CtryNm");
    const currencyName = readXmlTag(row, "CcyNm");
    const alphabeticCode = readXmlTag(row, "Ccy");
    const numericCode = readXmlTag(row, "CcyNbr");
    const minorUnit = readXmlTag(row, "CcyMnrUnts");
    if (countryName === undefined || currencyName === undefined || alphabeticCode === undefined || numericCode === undefined || minorUnit === undefined) continue;
    if (!/^[A-Z]{3}$/u.test(alphabeticCode) || !/^\d{3}$/u.test(numericCode)) continue;
    entries.push({
      countryName,
      currencyName,
      alphabeticCode,
      numericCode,
      minorUnit,
      isFund: hasXmlAttribute(row, "CcyNm", "IsFund")
    });
  }
  return {
    entries,
    ...(published !== undefined ? { published } : {})
  };
}

/** Converts official ISO 4217 code rows into FluxIQ-owned node facts and lexicon entries. */
export function buildIso4217CurrencyPack(xml: string, options: Iso4217BuildOptions = {}): Iso4217BuildResult {
  const layer = options.layer ?? "l1_global";
  const parsed = parseIso4217ListOneXml(xml);
  const facts: KnowledgeFact[] = [];
  const factIds = new Set<string>();
  const countryNames = new Map<string, Set<string>>();
  const currencyForms = new Map<string, Set<string>>();
  const currencyCodes = new Map<string, Iso4217CurrencyEntry>();

  const addFact = (predicate: string, args: readonly (string | number | boolean)[]): void => {
    const key = `${predicate}|${JSON.stringify(args)}`;
    if (factIds.has(key)) return;
    factIds.add(key);
    facts.push(knowledgeFactSchema.parse({
      id: `l1.iso4217.${stableId(key)}`,
      predicate,
      args: args.map((value) => ({ kind: "literal", value })),
      layer,
      evidenceGrade: "promoted",
      source: ISO_4217_LIST_ONE_SOURCE,
      license: ISO_4217_LIST_ONE_LICENSE
    }));
  };

  for (const entry of parsed.entries) {
    const countryConcept = canonicalCountry(entry.countryName);
    if (countryConcept.length === 0) continue;
    const countryNode = options.countryNodeByName?.get(countryConcept) ?? `country_${countryConcept}`;
    addFact("country_name", [countryNode, entry.countryName]);
    addFact("is_a", [countryNode, "country"]);
    addFact("country_currency", [countryNode, entry.alphabeticCode]);
    addFact("currency_country", [entry.alphabeticCode, countryNode]);
    addFact("currency_numeric_code", [entry.alphabeticCode, entry.numericCode]);
    addFact("currency_minor_unit", [entry.alphabeticCode, parseMinorUnit(entry.minorUnit)]);
    addFact("currency_name", [entry.alphabeticCode, entry.currencyName]);
    addFact("currency_kind", [entry.alphabeticCode, entry.isFund ? "fund" : "currency"]);
    addFact("is_a", [entry.alphabeticCode, entry.isFund ? "currency_fund_code" : "currency"]);

    const names = countryNames.get(countryNode) ?? new Set<string>();
    names.add(entry.countryName);
    countryNames.set(countryNode, names);
    const forms = currencyForms.get(entry.alphabeticCode) ?? new Set<string>();
    forms.add(entry.alphabeticCode);
    forms.add(entry.currencyName);
    currencyForms.set(entry.alphabeticCode, forms);
    currencyCodes.set(entry.alphabeticCode, entry);
  }

  const lexicon: ConceptLexiconEntry[] = [];
  for (const [countryNode, names] of [...countryNames.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
    lexicon.push(conceptLexiconEntrySchema.parse({
      id: `l1.iso4217.lex.${countryNode}`,
      concept: countryNode,
      surfaceForms: [...names].sort(),
      polarity: "neutral",
      partOfSpeech: "noun",
      layer,
      evidenceGrade: "promoted",
      matchWeight: 0.96,
      source: ISO_4217_LIST_ONE_SOURCE,
      license: ISO_4217_LIST_ONE_LICENSE
    }));
  }
  for (const [code, forms] of [...currencyForms.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
    const currency = currencyCodes.get(code);
    if (currency === undefined) continue;
    lexicon.push(conceptLexiconEntrySchema.parse({
      id: `l1.iso4217.lex.currency.${code.toLowerCase()}`,
      concept: code,
      surfaceForms: [...forms].sort(),
      polarity: "neutral",
      partOfSpeech: "symbol",
      layer,
      evidenceGrade: "promoted",
      matchWeight: 0.99,
      source: ISO_4217_LIST_ONE_SOURCE,
      license: ISO_4217_LIST_ONE_LICENSE
    }));
  }

  const filteredFacts = filterDomainNeutralFacts(facts);
  const filteredLexicon = filterDomainNeutralLexicon(lexicon);
  return {
    facts: filteredFacts.kept,
    lexicon: filteredLexicon.kept,
    stats: {
      ...(parsed.published !== undefined ? { published: parsed.published } : {}),
      entries: parsed.entries.length,
      countries: countryNames.size,
      codes: currencyCodes.size,
      fundCodes: [...currencyCodes.values()].filter((entry) => entry.isFund).length,
      facts: filteredFacts.kept.length,
      lexiconEntries: filteredLexicon.kept.length
    }
  };
}

/** Downloads the small authoritative XML list into the trainer-only cache. */
export async function fetchIso4217ListOne(options: FetchIso4217Options = {}): Promise<string> {
  const url = options.url ?? ISO_4217_LIST_ONE_URL;
  const cacheDir = options.cacheDir ?? path.resolve(process.cwd(), ".tmp", "knowledge-trainer-cache");
  const cachePath = path.join(cacheDir, "iso-4217-list-one.xml");
  if (options.forceRefresh !== true) {
    try {
      const cacheStat = await stat(cachePath);
      if (!cacheStat.isFile() || cacheStat.size === 0) throw new Error("iso_4217.invalid_cache:empty_file");
      return await readFile(cachePath, "utf8");
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
    }
  }
  const response = await (options.fetchImpl ?? fetch)(url);
  if (!response.ok) throw new Error(`iso_4217.download_failed:${String(response.status)}`);
  const xml = await response.text();
  if (!xml.includes("<ISO_4217") || !xml.includes("<CcyTbl>")) throw new Error("iso_4217.invalid_list_one_xml");
  await mkdir(cacheDir, { recursive: true });
  const tempPath = `${cachePath}.tmp`;
  await writeFile(tempPath, xml, "utf8");
  await rename(tempPath, cachePath);
  return xml;
}
