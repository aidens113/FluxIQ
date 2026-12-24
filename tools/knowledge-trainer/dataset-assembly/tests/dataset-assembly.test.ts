import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "../../../../packages/contracts/src/connections.ts";
import {
  assembleGlobalModelV1,
  extractWordNetKnowledge,
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon,
  findBannedDomainTerms,
  isDomainNeutralText,
  parseOewnYaml,
  parseSchemaOrgOntology,
  type SchemaOrgGraphDocument
} from "../index.ts";

describe("dataset-assembly (offline deterministic pipeline)", () => {
  it("filters web/browser/DOM/HTML/CSS/URL/selector/page/site/click/tab terms while keeping neutral terms", () => {
    expect(findBannedDomainTerms("WebPage")).toEqual(
      expect.arrayContaining(["web", "page", "web page"])
    );
    expect(findBannedDomainTerms("webpage")).toContain("webpage");
    expect(findBannedDomainTerms("CheckoutPage")).toContain("page");
    expect(findBannedDomainTerms("CSSSelectorType")).toEqual(
      expect.arrayContaining(["css", "selector"])
    );
    expect(findBannedDomainTerms("open_browser_tab")).toEqual(
      expect.arrayContaining(["browser", "tab"])
    );
    expect(findBannedDomainTerms("click_xpath_iframe_cookie")).toEqual(
      expect.arrayContaining(["click", "xpath", "iframe", "cookie"])
    );
    expect(findBannedDomainTerms("contentUrl")).toContain("url");
    expect(findBannedDomainTerms("scroll_site_dom_html")).toEqual(
      expect.arrayContaining(["scroll", "site", "dom", "html"])
    );

    // Neutral words that contain substrings like "dom", "tab", "page", "site" must stay allowed
    expect(isDomainNeutralText("domain_neutral_table_package_composite")).toBe(true);
    expect(isDomainNeutralText("buy_action")).toBe(true);
    expect(isDomainNeutralText("drinking_vessel")).toBe(true);
    expect(isDomainNeutralText("order_delivered")).toBe(true);

    const factsFiltered = filterDomainNeutralFacts([
      {
        id: "f.neutral",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "flask" },
          { kind: "literal", value: "vessel" }
        ],
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "f.web",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "checkout_page" },
          { kind: "literal", value: "web_page" }
        ],
        layer: "l1_global",
        evidenceGrade: "promoted"
      }
    ]);
    expect(factsFiltered.kept).toHaveLength(1);
    expect(factsFiltered.droppedCount).toBe(1);

    const lexFiltered = filterDomainNeutralLexicon([
      {
        id: "l.mixed",
        concept: "open_item",
        surfaceForms: ["open item", "click page link", "inspect"],
        synonyms: ["open tab", "view details"],
        polarity: "neutral",
        layer: "l1_global",
        evidenceGrade: "linguistic_hypothesis"
      }
    ]);
    expect(lexFiltered.kept).toHaveLength(1);
    expect(lexFiltered.kept[0]?.surfaceForms).toEqual(["open item", "inspect"]);
    expect(lexFiltered.kept[0]?.synonyms).toEqual(["view details"]);
    expect(lexFiltered.droppedPhrases).toBe(2);
  });

  it("parses Schema.org JSON-LD offline and strips web-specific classes/properties", () => {
    const mockDoc: SchemaOrgGraphDocument = {
      "@graph": [
        { "@id": "schema:Thing", "@type": "rdfs:Class", "rdfs:label": "Thing" },
        {
          "@id": "schema:Action",
          "@type": "rdfs:Class",
          "rdfs:label": "Action",
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:TradeAction",
          "@type": "rdfs:Class",
          "rdfs:label": "TradeAction",
          "rdfs:subClassOf": { "@id": "schema:Action" }
        },
        {
          "@id": "schema:BuyAction",
          "@type": "rdfs:Class",
          "rdfs:label": "BuyAction",
          "rdfs:subClassOf": { "@id": "schema:TradeAction" }
        },
        {
          "@id": "schema:Offer",
          "@type": "rdfs:Class",
          "rdfs:label": "Offer",
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:ItemAvailability",
          "@type": "rdfs:Class",
          "rdfs:label": "ItemAvailability",
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:WebPage",
          "@type": "rdfs:Class",
          "rdfs:label": "WebPage",
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:price",
          "@type": "rdf:Property",
          "rdfs:label": "price",
          "schema:domainIncludes": [{ "@id": "schema:Offer" }, { "@id": "schema:WebPage" }]
        },
        {
          "@id": "schema:Discontinued",
          "@type": "schema:ItemAvailability",
          "rdfs:label": "Discontinued"
        }
      ]
    };

    const parsed = parseSchemaOrgOntology(mockDoc);
    expect(parsed.facts.some((f) => f.id === "l1.schema.is_a.buy_action.trade_action")).toBe(true);
    expect(parsed.facts.some((f) => f.id === "l1.schema.has_property.offer.price")).toBe(true);
    expect(parsed.facts.some((f) => f.id === "l1.schema.negates.discontinued.available")).toBe(true);
    expect(parsed.facts.some((f) => f.id.includes("web_page"))).toBe(false);
    expect(parsed.lexicon.some((l) => l.concept === "discontinued")).toBe(true);
    expect(parsed.lexicon.some((l) => l.concept === "buy_action")).toBe(true);
  });

  it("parses Open English WordNet YAML offline and assembles a verified deterministic pack", () => {
    const mockYaml = `
03802912-n:
  definition:
  - with handle and usually cylindrical
  hypernym:
  - 04538393-n
  members:
  - mug
  partOfSpeech: n
04538393-n:
  definition:
  - an object used as a container
  hypernym:
  - 03099154-n
  members:
  - vessel
  partOfSpeech: n
03099154-n:
  definition:
  - any object that can be used to hold things
  hypernym:
  - 00022119-n
  members:
  - container
  partOfSpeech: n
00022119-n:
  definition:
  - a man-made object taken as a whole
  members:
  - artifact
  partOfSpeech: n
02243552-v:
  definition:
  - get by special effort
  members:
  - procure
  - secure
  partOfSpeech: v
00666401-v:
  definition:
  - confirm the truth of
  members:
  - verify
  partOfSpeech: v
`;

    const synsets = parseOewnYaml(mockYaml, "mock.yaml");
    expect(synsets.size).toBe(6);

    const extracted = extractWordNetKnowledge(synsets);
    expect(extracted.facts.some((f) => f.id === "l1.oewn.is_a.mug.vessel")).toBe(true);
    expect(extracted.facts.some((f) => f.id === "l1.oewn.is_a.vessel.container")).toBe(true);
    expect(extracted.facts.some((f) => f.id === "l1.oewn.is_a.container.artifact")).toBe(true);
    expect(extracted.lexicon.some((l) => l.concept === "acquire_action" && l.surfaceForms.includes("procure"))).toBe(true);
    expect(extracted.lexicon.some((l) => l.concept === "verify_action" && l.surfaceForms.includes("verify"))).toBe(true);

    const emptySchema = parseSchemaOrgOntology({ "@graph": [] });
    const run1 = assembleGlobalModelV1({ schemaOrg: emptySchema, wordNet: extracted });
    const run2 = assembleGlobalModelV1({ schemaOrg: emptySchema, wordNet: extracted });

    expect(run1.verification.ok).toBe(true);
    expect(run1.pack.digest).toBe(run2.pack.digest);
    expect(run1.pack.digest).toBe(computeKnowledgePackDigest(run1.pack));
  });
});
