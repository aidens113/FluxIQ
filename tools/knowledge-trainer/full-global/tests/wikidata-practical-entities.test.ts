import { describe, expect, it } from "vitest";
import { buildWikidataPracticalPack, buildWikidataQuery, parseWikidataBindings, type WikidataFamily } from "../wikidata-practical-entities.ts";

const COUNTRY_FAMILY: WikidataFamily = { id: "country", rootQid: "Q6256", label: "country", limit: 1_000 };

describe("Wikidata offline training subset", () => {
  it("uses finite one-level class paths and only family-specific code fields", () => {
    const softwareQuery = buildWikidataQuery({ id: "software", rootQid: "Q7397", label: "software", limit: 9_000 });
    const countryQuery = buildWikidataQuery(COUNTRY_FAMILY);
    expect(softwareQuery).toContain("?item wdt:P31/wdt:P279 wd:Q7397.");
    expect(softwareQuery).not.toContain("wdt:P279*");
    expect(softwareQuery).not.toContain("wdt:P297");
    expect(softwareQuery).toContain("?item wikibase:sitelinks ?sitelinks.");
    expect(softwareQuery).toContain("ORDER BY DESC(?sitelinks) ?item");
    expect(countryQuery).toContain("?item wdt:P297 ?alpha2.");
    expect(countryQuery).not.toContain("wdt:P1195");
    expect(buildWikidataQuery({ id: "region", rootQid: "Q56061", label: "region", limit: 4_000 })).toContain("?item wdt:P300 ?regionCode.");
  });

  it("drops Wikidata result rows whose English label is only the QID fallback", () => {
    const entities = parseWikidataBindings([
      { item: { value: "http://www.wikidata.org/entity/Q30" }, itemLabel: { value: "Q30" } },
      { item: { value: "http://www.wikidata.org/entity/Q16" }, itemLabel: { value: "Canada" } }
    ], COUNTRY_FAMILY);
    expect(entities.map((entity) => entity.qid)).toEqual(["Q16"]);
  });

  it("normalizes country codes and file extensions into internal facts", () => {
    const countries = parseWikidataBindings([
      { item: { value: "http://www.wikidata.org/entity/Q30" }, itemLabel: { value: "United States" }, alpha2: { value: "US" }, alpha3: { value: "USA" }, numeric: { value: "840" } }
    ], COUNTRY_FAMILY);
    const entities = [
      ...countries,
      { qid: "Q42332", label: "Portable Document Format", family: "file_format", fileExtension: "pdf" }
    ];
    const result = buildWikidataPracticalPack(entities);
    expect(result.facts.some((fact) => fact.predicate === "country_code" && fact.args[1]?.kind === "literal" && fact.args[1].value === "US")).toBe(true);
    expect(result.facts.some((fact) => fact.predicate === "file_extension" && fact.args[1]?.kind === "literal" && fact.args[1].value === "pdf")).toBe(true);
    expect(result.lexicon.some((entry) => entry.concept === "country_us")).toBe(true);
  });

  it("caps normalized model input at 50,000 entities", () => {
    const result = buildWikidataPracticalPack(Array.from({ length: 50_010 }, (_, index) => ({ qid: `Q${index + 1}`, label: `Entity ${String(index + 1)}`, family: "software" })));
    expect(result.stats.entities).toBe(50_000);
  });
});
