import { defineEnvironment, z } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { buildFieldAliasIndex } from "../constraints.ts";
import { extractAndShapeRecords, resolveRecordFieldValue } from "../extraction-engine.ts";
import { tokenizeFieldKey } from "../field-match-fallbacks.ts";

const NEUTRAL_ENV = defineEnvironment({
  id: "ref-attr-tooltip-match-env",
  title: "Reference Entry, Data Attr, and Tooltip Field Match Test Env",
  runtime: "neutral",
  attributes: {
    role: { weight: 3, compare: "exact", showToModel: false },
    text: { weight: 3, compare: "text" },
    title: { weight: 3, compare: "text" }
  },
  identity: { idFrom: ["role", "text", "title"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {
    activate: { description: "Activate control.", params: z.object({}), returns: "view" }
  },
  guidance: { instructions: "Read neutral records." },
  words: { view: "screen", node: "item" }
});

const KB = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], NEUTRAL_ENV);
const ALIAS_INDEX = buildFieldAliasIndex({ kb: KB });

describe("reference-entry identifier aliases, data-* normalization, and tooltip *_title disambiguation", () => {
  it("matches all 18 identifier/option/reference-entry aliases across code_a, term, dt, name, title, and heading", () => {
    const requestedColumns = [
      "option", "flag", "setting", "parameter", "param", "property", "prop",
      "directive", "command", "keyword", "symbol", "function", "method",
      "formula", "package", "module", "crate", "gem"
    ] as const;

    const codeRefRecord = {
      code_a: "allowUnreachableCode",
      code_a_url: "https://example.org/ref#allowUnreachableCode",
      p: "Disable error reporting for unreachable code in structured blocks."
    };
    const termRecord = {
      term: "abs(X)",
      description: "Returns the absolute value of the numeric argument X."
    };
    const dtRecord = {
      dt: "--strict-null-checks",
      dd: "Require explicit handling of absent values across expressions."
    };
    const namedRecord = { name: "strictMode", description: "Enables strict validation." };
    const titledRecord = { title: "sort_by", description: "Sorts elements by key." };
    const headedRecord = { heading: "max_retries", description: "Maximum retry attempts." };

    for (const col of requestedColumns) {
      expect(resolveRecordFieldValue(codeRefRecord, col, ALIAS_INDEX)).toEqual({
        found: true,
        key: "code_a",
        value: "allowUnreachableCode"
      });
      expect(resolveRecordFieldValue(termRecord, col, ALIAS_INDEX)).toEqual({
        found: true,
        key: "term",
        value: "abs(X)"
      });
      expect(resolveRecordFieldValue(dtRecord, col, ALIAS_INDEX)).toEqual({
        found: true,
        key: "dt",
        value: "--strict-null-checks"
      });
      expect(resolveRecordFieldValue(namedRecord, col, ALIAS_INDEX).value).toBe("strictMode");
      expect(resolveRecordFieldValue(titledRecord, col, ALIAS_INDEX).value).toBe("sort_by");
      expect(resolveRecordFieldValue(headedRecord, col, ALIAS_INDEX).value).toBe("max_retries");
    }

    // Plural, compound, and alias-free resolution work consistently.
    expect(resolveRecordFieldValue(codeRefRecord, "compilerOption").value).toBe("allowUnreachableCode");
    expect(resolveRecordFieldValue(codeRefRecord, "options").value).toBe("allowUnreachableCode");
    expect(resolveRecordFieldValue(termRecord, "sqlFunction").value).toBe("abs(X)");
    expect(resolveRecordFieldValue(termRecord, "functions").value).toBe("abs(X)");
    expect(resolveRecordFieldValue(dtRecord, "cliFlags").value).toBe("--strict-null-checks");

    // Exact column still wins when present alongside title/code_a.
    expect(
      resolveRecordFieldValue({ title: "CLI Guide", option: "--verbose" }, "option", ALIAS_INDEX)
    ).toEqual({
      found: true,
      key: "option",
      value: "--verbose"
    });

    // End-to-end shaping for code-reference and term-definition lists.
    const codeShaped = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["option", "description", "url"] },
      payloads: [[codeRefRecord]],
      kb: KB
    });
    expect(codeShaped.missingRequiredFields).toEqual([]);
    expect(codeShaped.rows).toEqual([
      {
        option: "allowUnreachableCode",
        description: "Disable error reporting for unreachable code in structured blocks.",
        url: "https://example.org/ref#allowUnreachableCode"
      }
    ]);

    const termShaped = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["function", "description"] },
      payloads: [[termRecord]],
      kb: KB
    });
    expect(termShaped.missingRequiredFields).toEqual([]);
    expect(termShaped.rows).toEqual([
      {
        function: "abs(X)",
        description: "Returns the absolute value of the numeric argument X."
      }
    ]);
  });

  it("normalizes leading data-* prefixes, prefers visible primary columns, and ignores noisy data-* metadata", () => {
    expect(tokenizeFieldKey("data-brand")).toEqual(["brand"]);
    expect(tokenizeFieldKey("data-baseprice")).toEqual(["baseprice"]);
    expect(tokenizeFieldKey("data-sku")).toEqual(["sku"]);
    expect(tokenizeFieldKey("data_price", true)).toEqual(["price"]);
    expect(tokenizeFieldKey("data_source")).toEqual(["data", "source"]);
    expect(tokenizeFieldKey("data")).toEqual(["data"]);

    const dataOnlyCard = {
      "data-brand": "Acme",
      "data-baseprice": "49.99",
      "data-rating": "4.7",
      "data-sku": "ACM-900",
      "data-category": "Hardware",
      "data-stock": "in_stock",
      "data-id": "998877",
      "data-businesslocations": "North East South West Central Hub",
      "data-hiddenincountries": "DE, FR, IT, ES, NL"
    };

    expect(resolveRecordFieldValue(dataOnlyCard, "brand", ALIAS_INDEX)).toEqual({
      found: true,
      key: "data-brand",
      value: "Acme"
    });
    expect(resolveRecordFieldValue(dataOnlyCard, "price", ALIAS_INDEX)).toEqual({
      found: true,
      key: "data-baseprice",
      value: "49.99"
    });
    expect(resolveRecordFieldValue(dataOnlyCard, "rating", ALIAS_INDEX)).toEqual({
      found: true,
      key: "data-rating",
      value: "4.7"
    });
    expect(resolveRecordFieldValue(dataOnlyCard, "sku", ALIAS_INDEX)).toEqual({
      found: true,
      key: "data-sku",
      value: "ACM-900"
    });
    expect(resolveRecordFieldValue(dataOnlyCard, "category", ALIAS_INDEX)).toEqual({
      found: true,
      key: "data-category",
      value: "Hardware"
    });
    expect(resolveRecordFieldValue(dataOnlyCard, "stock", ALIAS_INDEX)).toEqual({
      found: true,
      key: "data-stock",
      value: "in_stock"
    });

    // Exact data-price wins over data-baseprice, and underscore data_price also works.
    expect(
      resolveRecordFieldValue(
        { "data-baseprice": "59.99", "data-price": "44.99" },
        "price",
        ALIAS_INDEX
      )
    ).toEqual({
      found: true,
      key: "data-price",
      value: "44.99"
    });
    expect(resolveRecordFieldValue({ data_price: "39.00" }, "price", ALIAS_INDEX).value).toBe("39.00");

    // Visible primary columns always beat data-* attributes when both exist.
    const mixedCard = {
      ...dataOnlyCard,
      "data-price": "49.99",
      "data-title": "raw-attr-slug",
      "h2_product-title_a": "Acme Pro Drill",
      "h2_product-title_a_url": "https://example.org/p/acme-pro-drill",
      pricing_card_price_number: "$42.50",
      span_brand: "Acme Industrial"
    };
    expect(resolveRecordFieldValue(mixedCard, "title", ALIAS_INDEX)).toEqual({
      found: true,
      key: "h2_product-title_a",
      value: "Acme Pro Drill"
    });
    expect(resolveRecordFieldValue(mixedCard, "price", ALIAS_INDEX)).toEqual({
      found: true,
      key: "pricing_card_price_number",
      value: "$42.50"
    });
    expect(resolveRecordFieldValue(mixedCard, "brand", ALIAS_INDEX)).toEqual({
      found: true,
      key: "span_brand",
      value: "Acme Industrial"
    });

    // Noisy data-* metadata is ignored unless explicitly requested by its data_* name.
    expect(resolveRecordFieldValue(dataOnlyCard, "id", ALIAS_INDEX).found).toBe(false);
    expect(resolveRecordFieldValue(dataOnlyCard, "productNumber", ALIAS_INDEX).found).toBe(false);
    expect(resolveRecordFieldValue(dataOnlyCard, "location", ALIAS_INDEX).found).toBe(false);
    expect(resolveRecordFieldValue(dataOnlyCard, "locations", ALIAS_INDEX).found).toBe(false);
    expect(resolveRecordFieldValue(dataOnlyCard, "country", ALIAS_INDEX).found).toBe(false);
    expect(resolveRecordFieldValue(dataOnlyCard, "countries", ALIAS_INDEX).found).toBe(false);
    expect(resolveRecordFieldValue(dataOnlyCard, "description", ALIAS_INDEX).found).toBe(false);
    expect(resolveRecordFieldValue(dataOnlyCard, "dataId", ALIAS_INDEX)).toEqual({
      found: true,
      key: "data-id",
      value: "998877"
    });

    // Guard against compound suffix false positives on unrelated words.
    expect(
      resolveRecordFieldValue({ heading: "Main", subtitle: "Sub" }, "title", ALIAS_INDEX).key
    ).toBe("heading");
    expect(
      resolveRecordFieldValue({ title: "Post Title", username: "alice" }, "name", ALIAS_INDEX).key
    ).toBe("title");
    expect(resolveRecordFieldValue({ update: "minor" }, "date", ALIAS_INDEX).found).toBe(false);
    expect(resolveRecordFieldValue({ discount: "20%" }, "count", ALIAS_INDEX).found).toBe(false);
  });

  it("disambiguates widget tooltip *_title keys from real titles while allowing rating tooltips to match rating", () => {
    const productCard = {
      "h2_product-title_a": "Ultra Quiet Keyboard",
      "h2_product-title_a_url": "https://example.org/p/keyboard",
      "div_ratings-small_a": "(42)",
      "div_ratings-small_a_title": "4.8 out of 5 stars",
      buttons_a_btn_title: "View item",
      pricing_main_price_number: "$89.99",
      "data-brand": "KeyCraft",
      "data-baseprice": "99.99",
      "data-id": "554433",
      "data-businesslocations": "101,102",
      "data-hiddenincountries": "ZZ"
    };

    expect(resolveRecordFieldValue(productCard, "title", ALIAS_INDEX)).toEqual({
      found: true,
      key: "h2_product-title_a",
      value: "Ultra Quiet Keyboard"
    });
    expect(resolveRecordFieldValue(productCard, "rating", ALIAS_INDEX)).toEqual({
      found: true,
      key: "div_ratings-small_a_title",
      value: "4.8 out of 5 stars"
    });

    // Genuine heading/name and term columns beat both widget tooltips and generic *_a_title tooltips.
    expect(
      resolveRecordFieldValue(
        {
          h2_itemprop_name: "Compact Monitor",
          "div_ratings-small_a_title": "4.6 out of 5 stars",
          buttons_a_btn_title: "View item",
          card_a_title: "Open product"
        },
        "title",
        ALIAS_INDEX
      )
    ).toEqual({
      found: true,
      key: "h2_itemprop_name",
      value: "Compact Monitor"
    });

    expect(
      resolveRecordFieldValue(
        {
          term: "coalesce(X, Y)",
          "div_ratings-small_a_title": "4.9 out of 5 stars",
          buttons_a_btn_title: "Copy example",
          card_a_title: "Open docs"
        },
        "title",
        ALIAS_INDEX
      )
    ).toEqual({
      found: true,
      key: "term",
      value: "coalesce(X, Y)"
    });

    // Visible title link beats its own tooltip attribute.
    expect(
      resolveRecordFieldValue(
        {
          "h2_product-title_a": "Ultra Quiet Keyboard",
          "h2_product-title_a_title": "Ultra Quiet Keyboard (tooltip)"
        },
        "title",
        ALIAS_INDEX
      ).key
    ).toBe("h2_product-title_a");

    // Widget tooltip *_title keys alone never spoof title (neither in Tier 3 nor Tier 4).
    expect(
      resolveRecordFieldValue(
        {
          "div_ratings-small_a_title": "4.8 out of 5 stars",
          buttons_a_btn_title: "View item"
        },
        "title",
        ALIAS_INDEX
      ).found
    ).toBe(false);

    // Legitimate entity *_title keys like review_title still resolve normally.
    expect(
      resolveRecordFieldValue({ review_title: "Quiet and solid build", rating: "5" }, "title", ALIAS_INDEX)
    ).toEqual({
      found: true,
      key: "review_title",
      value: "Quiet and solid build"
    });

    // End-to-end projection on full catalog card.
    const shaped = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["title", "brand", "price", "rating", "url"] },
      payloads: [[productCard]],
      kb: KB
    });
    expect(shaped.missingRequiredFields).toEqual([]);
    expect(shaped.rows).toEqual([
      {
        title: "Ultra Quiet Keyboard",
        brand: "KeyCraft",
        price: "$89.99",
        rating: "4.8 out of 5 stars",
        url: "https://example.org/p/keyboard"
      }
    ]);
  });
});
