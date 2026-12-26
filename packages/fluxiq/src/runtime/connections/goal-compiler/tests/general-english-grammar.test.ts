import { describe, expect, it } from "vitest";
import { goalSpecSchema } from "@fluxiq/contracts/connections";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { compilePlainEnglishGoal } from "../index.ts";
import { extractLeadingSiteFraming } from "../clause-splitter.ts";

describe("general domain-neutral English goal grammar", () => {
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1]);

  describe("1. Leading site/context prepositional framing", () => {
    it("parses parenthetical domains, disclaimers, From/On/The openers, and preserves (page 1)", () => {
      const parenDomain = compilePlainEnglishGoal({
        text: "On Registry Alpha (alpha.example.org), search for 'telemetry', sort the results by Popularity, and extract the module listings from page 1 as a table with columns name, version, and summary.",
        kb
      });
      expect(parenDomain.ok, parenDomain.ok ? "ok" : parenDomain.reason).toBe(true);
      if (parenDomain.ok) {
        const goal = goalSpecSchema.parse(parenDomain.goal);
        expect(goal.kind).toBe("sequence");
        expect(goal.inputBindings?.siteHint).toBe("Registry Alpha");
        if (goal.kind === "sequence") {
          expect(goal.steps.map((s) => s.id)).toEqual([
            "english.search_catalog",
            "english.sort_results",
            "english.extract_records"
          ]);
          const ext = goal.steps[2];
          expect(ext?.kind).toBe("extract_data");
          if (ext?.kind === "extract_data") {
            expect(ext.extraction?.batchLimit).toBe(1);
          }
        }
      }

      const readOnlyDisclaimer = compilePlainEnglishGoal({
        text: "On Atlas Catalog (read-only browsing only), search for 'optics', extract the instrument cards from page 1 of search results, and return every instrument priced under $40.00 as a table with columns title, maker, price, and url.",
        kb
      });
      expect(readOnlyDisclaimer.ok, readOnlyDisclaimer.ok ? "ok" : readOnlyDisclaimer.reason).toBe(true);
      if (readOnlyDisclaimer.ok && readOnlyDisclaimer.goal.kind === "sequence") {
        expect(readOnlyDisclaimer.goal.inputBindings?.siteHint).toBe("Atlas Catalog");
        const ext = readOnlyDisclaimer.goal.steps[1];
        expect(ext?.kind).toBe("extract_data");
        if (ext?.kind === "extract_data") {
          expect(ext.extraction?.batchLimit).toBe(1);
          expect(ext.constraints).toEqual(
            expect.arrayContaining([
              { field: "price", operator: "lte", value: { kind: "literal", value: 40 } }
            ])
          );
        }
      }

      const fromAndPageOne = compilePlainEnglishGoal({
        text: "From the Orbital Archive homepage, read the ranked telemetry table (page 1) and extract every beacon released in 2018 or later with columns beaconId, year, and signal.",
        kb
      });
      expect(fromAndPageOne.ok, fromAndPageOne.ok ? "ok" : fromAndPageOne.reason).toBe(true);
      if (fromAndPageOne.ok && fromAndPageOne.goal.kind === "extract_data") {
        expect(fromAndPageOne.goal.extraction?.batchLimit).toBe(1);
        expect(fromAndPageOne.goal.filter).toEqual({
          kind: "predicate",
          field: "year",
          operator: "gte",
          value: { kind: "literal", value: 2018 },
          valueKind: "number"
        });
      }
    });

    it("does not swallow unsafe framing verbs or date/event openers", () => {
      expect(extractLeadingSiteFraming("On settings delete account, do something").siteHint).toBeUndefined();
      expect(extractLeadingSiteFraming("On 2026-01-15, do something useful").siteHint).toBeUndefined();
      expect(extractLeadingSiteFraming("On load, show status").siteHint).toBeUndefined();

      const dateOpener = compilePlainEnglishGoal({
        text: "On 2026-01-15, do something useful",
        kb
      });
      expect(dateOpener.ok).toBe(false);
    });
  });

  describe("2. Open-vocabulary record/entity nouns in extraction & residual coverage", () => {
    it("compiles unseen domain nouns syntactically without closed noun lists", () => {
      const cases = [
        "On the Regional Lab Portal, extract the blood assays listed in the main assays table and return every assay whose sensitivity is at least 95% as a table with columns assayCode, sensitivity, and turnaround.",
        "On the Civic Transit Hub, browse through the first 2 pages of shuttle departures (stopping after page 2) and return every departure marked Delayed as a table with columns route, depot, status, and eta.",
        "On the Botanical Herbarium Index, extract both the Alpine and Coastal flora tables, keep every specimen with altitude of at least 1200 meters, and return a table with columns species, region, and altitude.",
        "On the Harbor Manifest Console, read the main vessel manifest table and return every barge or tanker whose cargo tonnage is at least 4.5, preserving the table order, as a table with columns vessel, tonnage, and berth."
      ];
      for (const text of cases) {
        const res = compilePlainEnglishGoal({ text, kb });
        expect(res.ok, `${text} => ${res.ok ? "ok" : res.reason}`).toBe(true);
        if (!res.ok) continue;
        expect(() => goalSpecSchema.parse(res.goal)).not.toThrow();
        expect(res.goal.kind).toBe("extract_data");
      }
    });
  });

  describe("3. General navigation, catalog search, sort alternatives, and facet filters", () => {
    it("compiles unquoted titled sections, catalog-scoped search, quick search, and search boxes", () => {
      const titledNav = compilePlainEnglishGoal({
        text: "On the Sports Ladder portal, open the Sprint leaderboard, extract the top 10 ranked athletes, and return them as a table with columns rank, handle, score, and country.",
        kb
      });
      expect(titledNav.ok, titledNav.ok ? "ok" : titledNav.reason).toBe(true);
      if (titledNav.ok && titledNav.goal.kind === "sequence") {
        expect(titledNav.goal.steps[0]?.id).toBe("english.navigate_section");
        if (titledNav.goal.steps[0]?.kind === "achieve_facts") {
          expect(titledNav.goal.steps[0].inputBindings?.navCategory).toBe("Sprint");
        }
        expect(titledNav.goal.steps[1]?.kind).toBe("extract_data");
      }

      const quickSearchAndFilter = compilePlainEnglishGoal({
        text: "On the Legal Gazette, run a quick search for 'grid storage' filtered to Directives only, and extract the resulting directives as a table with columns code, title, date, and status.",
        kb
      });
      expect(quickSearchAndFilter.ok, quickSearchAndFilter.ok ? "ok" : quickSearchAndFilter.reason).toBe(true);
      if (quickSearchAndFilter.ok && quickSearchAndFilter.goal.kind === "sequence") {
        expect(quickSearchAndFilter.goal.steps.map((s) => s.id)).toEqual([
          "english.search_catalog",
          "english.filter_results",
          "english.extract_records"
        ]);
        if (quickSearchAndFilter.goal.steps[1]?.kind === "achieve_facts") {
          expect(quickSearchAndFilter.goal.steps[1].inputBindings?.filterOption).toBe("Directives");
        }
      }

      const searchBoxAndSelect = compilePlainEnglishGoal({
        text: "On the Weather Desk homepage, use the regional forecast search box to look up 'Denver, CO', open its forecast page, and extract the upcoming forecast intervals from the Extended Outlook section as a table with columns interval, sky, and summary.",
        kb
      });
      expect(searchBoxAndSelect.ok, searchBoxAndSelect.ok ? "ok" : searchBoxAndSelect.reason).toBe(true);
      if (searchBoxAndSelect.ok && searchBoxAndSelect.goal.kind === "sequence") {
        expect(searchBoxAndSelect.goal.steps[0]?.id).toBe("english.search_catalog");
      }

      const selectToView = compilePlainEnglishGoal({
        text: "On the Park Atlas, select Oregon to view its reserves, go through the first 2 pages if paginated (stopping after page 2), keep only reserves designated as 'State Park' or 'Nature Preserve', and return a table with columns name, designation, and county.",
        kb
      });
      expect(selectToView.ok, selectToView.ok ? "ok" : selectToView.reason).toBe(true);
      if (selectToView.ok && selectToView.goal.kind === "sequence") {
        expect(selectToView.goal.steps[0]?.id).toBe("english.navigate_section");
        if (selectToView.goal.steps[0]?.kind === "achieve_facts") {
          expect(selectToView.goal.steps[0].inputBindings?.navCategory).toBe("Oregon");
        }
      }
    });

    it("handles sort alternatives and conditional sort controls without misbinding 'by' or 'available'", () => {
      const sortAlt = compilePlainEnglishGoal({
        text: "On the Journal Archive, search for 'battery chemistry', sort the results by Most Recent (or Publication Date), and go through the first 2 pages of search results (stopping after page 2). Return every manuscript whose title or snippet mentions 'lithium', 'sodium', or 'solid' (case-insensitive) as a table with columns id, title, date, and url.",
        kb
      });
      expect(sortAlt.ok, sortAlt.ok ? "ok" : sortAlt.reason).toBe(true);
      if (sortAlt.ok && sortAlt.goal.kind === "sequence") {
        const sortStep = sortAlt.goal.steps[1];
        expect(sortStep?.id).toBe("english.sort_results");
        if (sortStep?.kind === "achieve_facts") {
          expect(sortStep.inputBindings?.sortOption).toBe("Most Recent");
        }
        const ext = sortAlt.goal.steps[2];
        expect(ext?.kind).toBe("extract_data");
        if (ext?.kind === "extract_data") {
          expect(ext.extraction?.sort?.field).not.toBe("by");
          expect(ext.filter).toEqual({
            kind: "or",
            exprs: [
              { kind: "predicate", field: "title", operator: "contains", value: { kind: "literal", value: "lithium" }, targetFields: ["title", "snippet"], valueKind: "text" },
              { kind: "predicate", field: "title", operator: "contains", value: { kind: "literal", value: "sodium" }, targetFields: ["title", "snippet"], valueKind: "text" },
              { kind: "predicate", field: "title", operator: "contains", value: { kind: "literal", value: "solid" }, targetFields: ["title", "snippet"], valueKind: "text" }
            ]
          });
        }
      }

      const conditionalSort = compilePlainEnglishGoal({
        text: "On the Course Index, search for 'signal processing', filter to Free seminars, sort the results by Highest rated if a sort control is available, and extract the seminar cards from the first page as a table with columns title, school, rating, and url.",
        kb
      });
      expect(conditionalSort.ok, conditionalSort.ok ? "ok" : conditionalSort.reason).toBe(true);
      if (conditionalSort.ok && conditionalSort.goal.kind === "sequence") {
        const ext = conditionalSort.goal.steps[3];
        expect(ext?.kind).toBe("extract_data");
        if (ext?.kind === "extract_data") {
          expect(ext.constraints?.some((c) => c.field === "available") ?? false).toBe(false);
        }
      }
    });
  });

  describe("4. General for_each drill-downs & sequence(search/nav, for_each)", () => {
    it("compiles search/nav followed by for_each without mistaking adjectival 'matching' for a filter", () => {
      const searchDrill = compilePlainEnglishGoal({
        text: "On the Specimen Archive, search for 'quartz', open the first 4 matching specimen pages to inspect their mineral details, and return a table with columns title, origin, hardness, and url.",
        kb
      });
      expect(searchDrill.ok, searchDrill.ok ? "ok" : searchDrill.reason).toBe(true);
      if (searchDrill.ok && searchDrill.goal.kind === "sequence") {
        expect(searchDrill.goal.steps[0]?.id).toBe("english.search_catalog");
        const fe = searchDrill.goal.steps[1];
        expect(fe?.kind).toBe("for_each");
        if (fe?.kind === "for_each") {
          expect(fe.limit).toBe(4);
          expect(fe.source.filter).toBeUndefined();
          expect(fe.source.fields).toEqual(["title"]);
          if (fe.itemGoal.kind === "extract_data") {
            expect(fe.itemGoal.fields).toEqual(["title", "origin", "hardness", "url"]);
          }
        }
      }

      const commaReadDrill = compilePlainEnglishGoal({
        text: "On the Bakery Index, search for 'sourdough', open the first 3 loaf results, read each loaf's baker, bake time, and yield/servings, and return a table with columns title, baker, bakeTime, yield, and url.",
        kb
      });
      expect(commaReadDrill.ok, commaReadDrill.ok ? "ok" : commaReadDrill.reason).toBe(true);
      if (commaReadDrill.ok && commaReadDrill.goal.kind === "sequence") {
        expect(commaReadDrill.goal.steps[1]?.kind).toBe("for_each");
      }

      const navTakeDrill = compilePlainEnglishGoal({
        text: "On the Civic Directory, navigate to the 'Utilities' section, take the first 3 listed local agencies, open each agency's profile page to read its mission summary and office status (or contact line if status is not labeled), and return a table with columns agency, status, summary, and url.",
        kb
      });
      expect(navTakeDrill.ok, navTakeDrill.ok ? "ok" : navTakeDrill.reason).toBe(true);
      if (navTakeDrill.ok && navTakeDrill.goal.kind === "sequence") {
        expect(navTakeDrill.goal.steps[0]?.id).toBe("english.navigate_section");
        expect(navTakeDrill.goal.steps[1]?.kind).toBe("for_each");
      }
    });
  });

  describe("5. Numeric, year, percentage, currency, multi-OR, and starts-with filters", () => {
    it("compiles year bounds, ranges, percentages, leading decimals, signed polarity, price ranges, and starts-with", () => {
      const yearAndRating = compilePlainEnglishGoal({
        text: "On the Tabletop Index table (page 1), extract every tabletop set released in 2016 or later that has a Reviewer Score of at least 8.5, preserving rank order, as a table with columns rank, title, year, reviewerScore, and url.",
        kb
      });
      expect(yearAndRating.ok, yearAndRating.ok ? "ok" : yearAndRating.reason).toBe(true);
      if (yearAndRating.ok && yearAndRating.goal.kind === "extract_data") {
        expect(yearAndRating.goal.extraction?.batchLimit).toBe(1);
        expect(yearAndRating.goal.filter).toEqual({
          kind: "and",
          exprs: [
            { kind: "predicate", field: "year", operator: "gte", value: { kind: "literal", value: 2016 }, valueKind: "number" },
            { kind: "predicate", field: "reviewerScore", operator: "gte", value: { kind: "literal", value: 8.5 }, valueKind: "number" }
          ]
        });
      }

      const positivePct = compilePlainEnglishGoal({
        text: "On the Commodity Ticker table, inspect the top 25 assets on page 1 and return every asset whose 24h percentage change is positive (greater than 0%), preserving rank order, as a table with columns rank, symbol, price, and change24h.",
        kb
      });
      expect(positivePct.ok, positivePct.ok ? "ok" : positivePct.reason).toBe(true);
      if (positivePct.ok && positivePct.goal.kind === "extract_data") {
        expect(positivePct.goal.filter).toEqual({
          kind: "predicate",
          field: "change24h",
          operator: "gt",
          value: { kind: "literal", value: 0 },
          unit: "percent",
          valueKind: "number"
        });
      }

      const leadingDecimal = compilePlainEnglishGoal({
        text: "On the League Standings page, extract both the North and South Division standings tables, keep every squad with a winning percentage of at least .600, and return a table with columns division, squad, and winPct.",
        kb
      });
      expect(leadingDecimal.ok, leadingDecimal.ok ? "ok" : leadingDecimal.reason).toBe(true);
      if (leadingDecimal.ok && leadingDecimal.goal.kind === "extract_data") {
        expect(leadingDecimal.goal.filter).toEqual({
          kind: "predicate",
          field: "winning_percentage",
          operator: "gte",
          value: { kind: "literal", value: 0.6 },
          valueKind: "number"
        });
      }

      const priceRange = compilePlainEnglishGoal({
        text: "On Regional Classifieds tools for sale (read-only browse only), extract the first page of tool listings that show a price between $100 and $600 (inclusive), and return a table with columns title, price, area, and url.",
        kb
      });
      expect(priceRange.ok, priceRange.ok ? "ok" : priceRange.reason).toBe(true);
      if (priceRange.ok && priceRange.goal.kind === "extract_data") {
        expect(priceRange.goal.constraints).toEqual([
          { field: "price", operator: "gte", value: { kind: "literal", value: 100 } },
          { field: "price", operator: "lte", value: { kind: "literal", value: 600 } }
        ]);
      }

      // Uncomma'd 4+ digit currency and bare numeric bounds must never truncate to 3 digits.
      const uncommadUnder = compilePlainEnglishGoal({
        text: "On Hardware Catalog, extract laptops priced under $1500 as a table with columns title, price, and url.",
        kb
      });
      expect(uncommadUnder.ok, uncommadUnder.ok ? "ok" : uncommadUnder.reason).toBe(true);
      if (uncommadUnder.ok && uncommadUnder.goal.kind === "extract_data") {
        expect(uncommadUnder.goal.constraints).toEqual([
          { field: "price", operator: "lte", value: { kind: "literal", value: 1500 } }
        ]);
      }

      const commadUnder = compilePlainEnglishGoal({
        text: "On Hardware Catalog, extract laptops priced under $1,500 as a table with columns title, price, and url.",
        kb
      });
      expect(commadUnder.ok, commadUnder.ok ? "ok" : commadUnder.reason).toBe(true);
      if (commadUnder.ok && commadUnder.goal.kind === "extract_data") {
        expect(commadUnder.goal.constraints).toEqual([
          { field: "price", operator: "lte", value: { kind: "literal", value: 1500 } }
        ]);
      }

      const uncommadRange = compilePlainEnglishGoal({
        text: "On Hardware Catalog, extract workstations priced between $200 and $1500 as a table with columns title, price, and url.",
        kb
      });
      expect(uncommadRange.ok, uncommadRange.ok ? "ok" : uncommadRange.reason).toBe(true);
      if (uncommadRange.ok && uncommadRange.goal.kind === "extract_data") {
        expect(uncommadRange.goal.constraints).toEqual([
          { field: "price", operator: "gte", value: { kind: "literal", value: 200 } },
          { field: "price", operator: "lte", value: { kind: "literal", value: 1500 } }
        ]);
      }

      const uncommadDecimalAndBare = compilePlainEnglishGoal({
        text: "On Hardware Catalog, extract displays priced at least 1000 and under $2000.50 as a table with columns title, price, and url.",
        kb
      });
      expect(uncommadDecimalAndBare.ok, uncommadDecimalAndBare.ok ? "ok" : uncommadDecimalAndBare.reason).toBe(true);
      if (uncommadDecimalAndBare.ok && uncommadDecimalAndBare.goal.kind === "extract_data") {
        expect(uncommadDecimalAndBare.goal.constraints).toEqual(
          expect.arrayContaining([
            { field: "price", operator: "gte", value: { kind: "literal", value: 1000 } },
            { field: "price", operator: "lte", value: { kind: "literal", value: 2000.5 } }
          ])
        );
      }

      const bareUnderTable = compilePlainEnglishGoal({
        text: "On Hardware Catalog, extract routers priced under 1500 as a table with columns title, price, and url.",
        kb
      });
      expect(bareUnderTable.ok, bareUnderTable.ok ? "ok" : bareUnderTable.reason).toBe(true);
      if (bareUnderTable.ok && bareUnderTable.goal.kind === "extract_data") {
        expect(bareUnderTable.goal.constraints).toEqual([
          { field: "price", operator: "lte", value: { kind: "literal", value: 1500 } }
        ]);
      }

      const startsWithOr = compilePlainEnglishGoal({
        text: "On the Timezone Clock page, extract the stations table and return every listed station whose name starts with the letter 'S' or 'T' (case-insensitive), in table order, as a table with columns station, localTime, and url.",
        kb
      });
      expect(startsWithOr.ok, startsWithOr.ok ? "ok" : startsWithOr.reason).toBe(true);
      if (startsWithOr.ok && startsWithOr.goal.kind === "extract_data") {
        expect(startsWithOr.goal.filter).toEqual({
          kind: "or",
          exprs: [
            { kind: "predicate", field: "name", operator: "matches_concept", value: { kind: "literal", value: "starts with S" }, valueKind: "text" },
            { kind: "predicate", field: "name", operator: "matches_concept", value: { kind: "literal", value: "starts with T" }, valueKind: "text" }
          ]
        });
      }
    });
  });

  describe("6. Miscompilation regression guards & fail-closed rejection checks", () => {
    it("never miscompiles Type Checking, release noun modifiers, or preserving table order into form/publish/purchase", () => {
      const typeCheck = compilePlainEnglishGoal({
        text: "On the Compiler Reference page, find the 'Type Checking' section, extract the flags listed in that section whose name starts with 'no' or 'strict' (case-insensitive), and return a table with columns flag, summary, and url.",
        kb
      });
      expect(typeCheck.ok, typeCheck.ok ? "ok" : typeCheck.reason).toBe(true);
      if (typeCheck.ok) {
        expect(typeCheck.goal.id).not.toBe("english.submit_form");
        expect(typeCheck.goal.kind).toBe("extract_data");
      }

      const releaseNoun = compilePlainEnglishGoal({
        text: "On the Audio Archive release search, search for 'Blue Note', go through the first 2 pages of matching audio releases (stopping after page 2), and return each listing as a table with columns title, artist, year, and url.",
        kb
      });
      expect(releaseNoun.ok, releaseNoun.ok ? "ok" : releaseNoun.reason).toBe(true);
      if (releaseNoun.ok) {
        expect(releaseNoun.goal.id).not.toBe("english.publish_content");
        expect(releaseNoun.goal.kind).toBe("sequence");
      }

      const tableOrder = compilePlainEnglishGoal({
        text: "On the Labor Bureau 'Unemployment Rates' page, read the main ranked table and return every district whose unemployment rate is at least 4.0%, preserving the table order, as a table with columns district, rate, and rank.",
        kb
      });
      expect(tableOrder.ok, tableOrder.ok ? "ok" : tableOrder.reason).toBe(true);
      if (tableOrder.ok) {
        expect(tableOrder.goal.id).not.toBe("english.purchase_item");
        expect(tableOrder.goal.kind).toBe("extract_data");
        if (tableOrder.goal.kind === "extract_data") {
          expect(tableOrder.goal.filter).toEqual({
            kind: "predicate",
            field: "rate",
            operator: "gte",
            value: { kind: "literal", value: 4 },
            unit: "percent",
            valueKind: "number"
          });
        }
      }
    });

    it("ignores output column schema declarations when scanning for write/submit intents", () => {
      const writeIntents = new Set([
        "submit_form",
        "purchase_item",
        "publish_content",
        "delete_resource",
        "confirm_order"
      ]);

      const bareFinishOrder = compilePlainEnglishGoal({
        text: "return a table with columns title, finish, order, price, url",
        kb
      });
      expect(bareFinishOrder.ok, bareFinishOrder.ok ? "ok" : bareFinishOrder.reason).toBe(true);
      if (bareFinishOrder.ok) {
        expect(bareFinishOrder.goal.kind).toBe("extract_data");
        if (bareFinishOrder.goal.kind === "extract_data") {
          expect(bareFinishOrder.goal.fields).toEqual(["title", "finish", "order", "price", "url"]);
        }
        expect(bareFinishOrder.detectedIntents.some((intent) => writeIntents.has(intent))).toBe(false);
        expect(bareFinishOrder.goal.inputBindings?.lastingIntent).toBeUndefined();
      }

      const catalogFinishOrder = compilePlainEnglishGoal({
        text: "On the Hardware Catalog, extract the items from page 1 and return a table with columns title, finish, order, post, save, apply, price, url.",
        kb
      });
      expect(catalogFinishOrder.ok, catalogFinishOrder.ok ? "ok" : catalogFinishOrder.reason).toBe(true);
      if (catalogFinishOrder.ok) {
        expect(catalogFinishOrder.goal.kind).toBe("extract_data");
        if (catalogFinishOrder.goal.kind === "extract_data") {
          expect(catalogFinishOrder.goal.fields).toEqual([
            "title", "finish", "order", "post", "save", "apply", "price", "url"
          ]);
        }
        expect(catalogFinishOrder.detectedIntents.some((intent) => writeIntents.has(intent))).toBe(false);
        expect(catalogFinishOrder.goal.inputBindings?.lastingIntent).toBeUndefined();
      }

      const colonColumns = compilePlainEnglishGoal({
        text: "On the Hardware Catalog, read the product cards from page 1 and return a table with columns: title, finish, order, price, url",
        kb
      });
      expect(colonColumns.ok, colonColumns.ok ? "ok" : colonColumns.reason).toBe(true);
      if (colonColumns.ok) {
        expect(colonColumns.goal.kind).toBe("extract_data");
        expect(colonColumns.detectedIntents.some((intent) => writeIntents.has(intent))).toBe(false);
        expect(colonColumns.goal.inputBindings?.lastingIntent).toBeUndefined();
      }

      // Real write clauses following a column schema declaration still trigger write intent.
      const realDeleteAfterColumns = compilePlainEnglishGoal({
        text: "Extract items with columns title, finish, price and then delete the account",
        kb
      });
      expect(realDeleteAfterColumns.ok).toBe(true);
      if (realDeleteAfterColumns.ok) {
        expect(realDeleteAfterColumns.goal.id).toBe("english.delete_resource");
        expect(realDeleteAfterColumns.goal.inputBindings?.lastingIntent).toBe(true);
      }
    });

    it("still rejects vague, unsupported, and unhandled compound prompts", () => {
      const rejected = [
        "do something useful",
        "make it better",
        "do the thing",
        "handle it",
        "search",
        "buy it",
        "extract patients and email the summary to ops@example.org",
        "list pallets and compute the average weight",
        "return sensors that survived the storm last winter",
        "read entries and notify the supervisor if any exceed baseline"
      ];
      for (const text of rejected) {
        const res = compilePlainEnglishGoal({ text, kb });
        expect(res.ok, `expected rejection for "${text}"`).toBe(false);
        if (!res.ok) {
          expect(["ambiguous", "unsupported_intent"]).toContain(res.code);
        }
      }
    });
  });
});
