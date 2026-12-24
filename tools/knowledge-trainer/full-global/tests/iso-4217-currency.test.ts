import { describe, expect, it } from "vitest";
import type { KnowledgeFact } from "../../../../packages/contracts/src/connections.ts";
import {
  buildIso4217CurrencyPack,
  ISO_4217_LIST_ONE_LICENSE,
  parseIso4217ListOneXml
} from "../iso-4217-currency.ts";

const SAMPLE_ISO_4217_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ISO_4217 Pblshd="2026-09-17"><CcyTbl>
  <CcyNtry><CtryNm>ALAND ISLANDS</CtryNm><CcyNm>Euro &amp; cent</CcyNm><Ccy>EUR</Ccy><CcyNbr>978</CcyNbr><CcyMnrUnts>2</CcyMnrUnts></CcyNtry>
  <CcyNtry><CtryNm>JAPAN</CtryNm><CcyNm>Yen</CcyNm><Ccy>JPY</Ccy><CcyNbr>392</CcyNbr><CcyMnrUnts>0</CcyMnrUnts></CcyNtry>
  <CcyNtry><CtryNm>ARAB MONETARY FUND</CtryNm><CcyNm IsFund="true">Arab Accounting Dinar</CcyNm><Ccy>XAD</Ccy><CcyNbr>396</CcyNbr><CcyMnrUnts>2</CcyMnrUnts></CcyNtry>
  <CcyNtry><CtryNm>ANTARCTICA</CtryNm><CcyNm>No universal currency</CcyNm></CcyNtry>
</CcyTbl></ISO_4217>`;

function literalArgs(fact: KnowledgeFact): readonly unknown[] {
  return fact.args.flatMap((term) => term.kind === "literal" && term.value !== undefined ? [term.value] : []);
}

describe("ISO 4217 current currency list", () => {
  it("parses authoritative rows, preserves numeric and minor-unit values, and skips no-currency rows", () => {
    const parsed = parseIso4217ListOneXml(SAMPLE_ISO_4217_XML);
    expect(parsed.published).toBe("2026-09-17");
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries.find((entry) => entry.alphabeticCode === "XAD")?.isFund).toBe(true);
  });

  it("normalizes currency and country data into attributed FluxIQ node facts", () => {
    const result = buildIso4217CurrencyPack(SAMPLE_ISO_4217_XML, {
      countryNodeByName: new Map([["japan", "country_jp"]])
    });
    const hasFact = (predicate: string, ...args: readonly (string | number | boolean)[]): boolean =>
      result.facts.some((fact) => fact.predicate === predicate && JSON.stringify(literalArgs(fact)) === JSON.stringify(args));

    expect(result.stats.entries).toBe(3);
    expect(result.stats.countries).toBe(3);
    expect(result.stats.codes).toBe(3);
    expect(result.stats.fundCodes).toBe(1);
    expect(hasFact("country_currency", "country_jp", "JPY")).toBe(true);
    expect(hasFact("currency_numeric_code", "JPY", "392")).toBe(true);
    expect(hasFact("currency_minor_unit", "JPY", 0)).toBe(true);
    expect(hasFact("currency_kind", "XAD", "fund")).toBe(true);
    expect(result.lexicon.find((entry) => entry.concept === "EUR")?.surfaceForms).toContain("Euro & cent");
    expect(result.facts.every((fact) => fact.source === "iso-4217-six-list-one" && fact.license === ISO_4217_LIST_ONE_LICENSE)).toBe(true);
    expect(result.lexicon.every((entry) => entry.source === "iso-4217-six-list-one" && entry.license === ISO_4217_LIST_ONE_LICENSE)).toBe(true);
  });
});
