import { describe, expect, it } from "vitest";
import { goalSpecSchema } from "@fluxiq/contracts/connections";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  compileGoalWithGrammar,
  compilePlainEnglishGoal,
  createCachedGoalCompiler
} from "../index.ts";

describe("multi-clause fail-closed goal compiler (Wave 2 WS-2)", () => {
  const v1Kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1]);

  describe("4 audited real-world prompts", () => {
    it("1. HN Show HN (2 pages, clicking More once, points >= 20, comments >= 5, explicit columns, dedupe in page order)", () => {
      const prompt =
        "On Hacker News, open 'Show' (Show HN) section, and return every post from the first 2 pages (clicking More once) with at least 20 points and at least 5 comments, deduplicated in page order, as a table with columns title, points, comments, and url.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;

      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(2);

      const navStep = goal.steps[0]!;
      expect(navStep.kind).toBe("achieve_facts");
      if (navStep.kind === "achieve_facts") {
        expect(navStep.facts[0]?.atom).toEqual({
          predicate: "view_state",
          args: [{ kind: "literal", value: "show" }]
        });
        expect(navStep.inputBindings?.navCategory).toBe("Show");
        expect(navStep.inputBindings?.targetQuery).toBe("Show");
        expect(navStep.inputBindings?.targetSection).toBe("show");
        expect(navStep.inputBindings?.sectionLabel).toBe("Show HN");
      }

      const extractStep = goal.steps[1]!;
      expect(extractStep.kind).toBe("extract_data");
      if (extractStep.kind !== "extract_data") return;
      expect(extractStep.fields).toEqual(["title", "points", "comments", "url"]);
      expect(extractStep.extraction?.batchLimit).toBe(2);
      expect(extractStep.extraction?.rowLimit).toBeUndefined();
      expect(extractStep.extraction?.dedupeBy).toBe("all");
      expect(extractStep.extraction?.preserveOrder).toBe(true);
      expect(extractStep.select?.limit).toBeUndefined();
      expect(extractStep.filter).toEqual({
        kind: "and",
        exprs: [
          {
            kind: "predicate",
            field: "points",
            operator: "gte",
            value: { kind: "literal", value: 20 },
            unit: "points",
            valueKind: "number"
          },
          {
            kind: "predicate",
            field: "comments",
            operator: "gte",
            value: { kind: "literal", value: 5 },
            unit: "comments",
            valueKind: "number"
          }
        ]
      });
      // Never hijacked to `price`!
      expect(extractStep.constraints?.some((c) => c.field === "price")).toBe(false);
    });

    it("2. arXiv (search, sort by Submission date newest first, 2 pages, compound OR filter, columns)", () => {
      const prompt =
        "On arXiv, search for 'browser automation agent', sort by Submission date (newest first), and return every paper from the first 2 pages whose title or abstract mentions 'web' or 'browser', with columns title, authors, submitted date, and abstract.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;

      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(3);

      const searchStep = goal.steps[0]!;
      expect(searchStep.kind).toBe("achieve_facts");
      if (searchStep.kind === "achieve_facts") {
        expect(searchStep.facts[0]?.atom).toEqual({
          predicate: "view_state",
          args: [{ kind: "literal", value: "search_results" }]
        });
        expect(searchStep.inputBindings?.searchQuery).toBe("browser automation agent");
        expect(searchStep.inputBindings?.targetQuery).toBe("browser automation agent");
      }

      const sortStep = goal.steps[1]!;
      expect(sortStep.kind).toBe("achieve_facts");
      expect(sortStep.id).toBe("english.sort_results");
      if (sortStep.kind === "achieve_facts") {
        expect(sortStep.facts[0]?.atom).toEqual({
          predicate: "view_state",
          args: [{ kind: "literal", value: "sorted_results" }]
        });
        expect(sortStep.inputBindings?.sortOption).toBe("Submission date (newest first)");
        expect(sortStep.inputBindings?.sortDirection).toBe("desc");
      }

      const extractStep = goal.steps[2]!;
      expect(extractStep.kind).toBe("extract_data");
      if (extractStep.kind !== "extract_data") return;
      expect(extractStep.fields).toEqual(["title", "authors", "submitted_date", "abstract"]);
      expect(extractStep.extraction?.batchLimit).toBe(2);
      expect(extractStep.extraction?.rowLimit).toBeUndefined();
      expect(extractStep.extraction?.sort).toEqual({
        field: "submission_date",
        direction: "desc",
        applyInEnvironment: true
      });
      expect(extractStep.select).toEqual({
        targetVar: "item",
        orderBy: "submission_date",
        direction: "desc"
      });
      expect(extractStep.filter).toEqual({
        kind: "or",
        exprs: [
          {
            kind: "predicate",
            field: "title",
            operator: "contains",
            value: { kind: "literal", value: "web" },
            targetFields: ["title", "abstract"],
            valueKind: "text"
          },
          {
            kind: "predicate",
            field: "title",
            operator: "contains",
            value: { kind: "literal", value: "browser" },
            targetFields: ["title", "abstract"],
            valueKind: "text"
          }
        ]
      });
    });

    it("3a. Wikipedia Apollo (structured predicate compiles losslessly to latched sequence)", () => {
      const prompt =
        "On Wikipedia, search for 'Apollo program', open the article, find the table of crewed Apollo missions, and return missions whose outcome mentions 'landing', with columns mission, launch date, crew, and duration.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;

      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(3);
      expect(goal.steps[0]?.kind).toBe("achieve_facts");
      expect(goal.steps[1]?.kind).toBe("achieve_facts");
      if (goal.steps[1]?.kind === "achieve_facts") {
        expect(goal.steps[1].inputBindings?.navCategory).toBe("article");
        expect(goal.steps[1].inputBindings?.targetQuery).toBe("article");
        expect(goal.steps[1].inputBindings?.targetSection).toBe("article");
      }
      const extractStep = goal.steps[2]!;
      expect(extractStep.kind).toBe("extract_data");
      if (extractStep.kind !== "extract_data") return;
      expect(extractStep.fields).toEqual(["mission", "launch_date", "crew", "duration"]);
      expect(extractStep.extraction?.sourceHint).toBe("crewed Apollo missions");
      expect(extractStep.filter).toEqual({
        kind: "predicate",
        field: "outcome",
        operator: "contains",
        value: { kind: "literal", value: "landing" },
        valueKind: "text"
      });
    });

    it("3b. Wikipedia Apollo (semantic row predicate compiles cleanly to matches_concept in latched sequence)", () => {
      const prompt =
        "On Wikipedia, search for 'Apollo program', open the article, find the table of crewed Apollo missions, and return only missions that landed on the Moon, with columns mission, launch date, crew, and duration.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      const extractStep = goal.steps[2]!;
      expect(extractStep.kind).toBe("extract_data");
      if (extractStep.kind !== "extract_data") return;
      expect(extractStep.fields).toEqual(["mission", "launch_date", "crew", "duration"]);
      expect(extractStep.filter).toEqual({
        kind: "predicate",
        field: "label",
        operator: "matches_concept",
        value: { kind: "literal", value: "landed on the Moon" },
        valueKind: "text"
      });
    });

    it("4a. eldorado.gg OSRS accounts (top 200 with explicit columns compiles losslessly)", () => {
      const prompt =
        "Go to eldorado.gg OSRS accounts section, give top 200 results and provide columns title, price, seller, and rating.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;

      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(2);
      const nav = goal.steps[0]!;
      if (nav.kind === "achieve_facts") {
        expect(nav.inputBindings?.siteHint).toBe("eldorado.gg");
        expect(nav.inputBindings?.navCategory).toBe("OSRS accounts");
        expect(nav.inputBindings?.targetQuery).toBe("OSRS accounts");
        expect(nav.inputBindings?.targetSection).toBe("osrs_accounts");
      }
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["title", "price", "seller", "rating"]);
      expect(ext.extraction?.rowLimit).toBe(200);
      expect(ext.extraction?.batchLimit).toBeUndefined();
      expect(ext.select?.limit).toBe(200);
    });

    it("4b. eldorado.gg OSRS accounts (unenumerated 'columns of data on every account owner' fails closed)", () => {
      const prompt =
        "Go to eldorado.gg OSRS accounts section, give top 200 results and provide columns of data on every account owner.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(["ambiguous", "unsupported_intent"]).toContain(result.code);
    });
  });

  describe("8 additional real-site benchmark prompts", () => {
    it("5. OSRS Wiki quests (where mining lvl is > 30, never price)", () => {
      const prompt =
        "On OSRS Wiki, open quests section and return every quest where mining lvl is > 30, with columns name, difficulty, length, and quest points.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["name", "difficulty", "length", "quest_points"]);
      expect(ext.filter).toEqual({
        kind: "predicate",
        field: "mining_lvl",
        operator: "gt",
        value: { kind: "literal", value: 30 },
        valueKind: "number"
      });
    });

    it("6. GitHub Playwright (stars >= 1000 as metric, excluding archived -> NOT)", () => {
      const prompt =
        "On GitHub, search for 'playwright', sort by stars (highest first), and return top 20 repositories with at least 1000 stars, excluding archived, with columns name, stars, language, and description.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(3);
      expect(goal.steps[1]?.id).toBe("english.sort_results");
      if (goal.steps[1]?.kind === "achieve_facts") {
        expect(goal.steps[1].inputBindings?.sortOption).toBe("stars (highest first)");
        expect(goal.steps[1].inputBindings?.sortDirection).toBe("desc");
      }
      const ext = goal.steps[2]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["name", "stars", "language", "description"]);
      expect(ext.extraction?.rowLimit).toBe(20);
      expect(ext.extraction?.sort).toEqual({
        field: "stars",
        direction: "desc",
        applyInEnvironment: true
      });
      expect(ext.filter).toEqual({
        kind: "and",
        exprs: [
          {
            kind: "not",
            expr: {
              kind: "predicate",
              field: "label",
              operator: "contains",
              value: { kind: "literal", value: "archived" },
              valueKind: "text"
            }
          },
          {
            kind: "predicate",
            field: "stars",
            operator: "gte",
            value: { kind: "literal", value: 1000 },
            unit: "stars",
            valueKind: "number"
          }
        ]
      });
    });

    it("7. PyPI (search, first 2 pages -> batchLimit: 2, explicit columns)", () => {
      const prompt =
        "On PyPI, search for 'http client', and extract packages from the first 2 pages with columns name, version, released, and description.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["name", "version", "released", "description"]);
      expect(ext.extraction?.batchLimit).toBe(2);
      expect(ext.extraction?.rowLimit).toBeUndefined();
    });

    it("8. Crates.io (abbreviated 10k downloads filter, sort desc, rowLimit: 15)", () => {
      const prompt =
        "On crates.io, search for 'serde', sort by downloads (highest first), and return top 15 crates with over 10k downloads, with columns name, version, downloads, and description.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(3);
      expect(goal.steps[1]?.id).toBe("english.sort_results");
      if (goal.steps[1]?.kind === "achieve_facts") {
        expect(goal.steps[1].inputBindings?.sortOption).toBe("downloads (highest first)");
        expect(goal.steps[1].inputBindings?.sortDirection).toBe("desc");
      }
      const ext = goal.steps[2]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["name", "version", "downloads", "description"]);
      expect(ext.extraction?.rowLimit).toBe(15);
      expect(ext.extraction?.sort).toEqual({
        field: "downloads",
        direction: "desc",
        applyInEnvironment: true
      });
      expect(ext.filter).toEqual({
        kind: "predicate",
        field: "downloads",
        operator: "gt",
        value: { kind: "literal", value: 10000 },
        unit: "downloads",
        valueKind: "number"
      });
    });

    it("9. MDN Array drill-down (`for_each` inside latched sequence)", () => {
      const prompt =
        "On MDN, search for 'Array', open the top 5 methods and extract name, syntax, and description.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(2);
      const searchStep = goal.steps[0]!;
      expect(searchStep.kind).toBe("achieve_facts");
      if (searchStep.kind === "achieve_facts") {
        expect(searchStep.facts[0]?.atom).toEqual({
          predicate: "view_state",
          args: [{ kind: "literal", value: "search_results" }]
        });
        expect(searchStep.inputBindings?.searchQuery).toBe("Array");
        expect(searchStep.inputBindings?.targetQuery).toBe("Array");
      }
      const drill = goal.steps[1]!;
      expect(drill.kind).toBe("for_each");
      if (drill.kind !== "for_each") return;
      expect(drill.limit).toBe(5);
      expect(drill.returnToSource).toBe(true);
      expect(drill.source.extraction?.rowLimit).toBe(5);
      expect(drill.source.extraction?.sourceHint).toBe("methods");
      expect(drill.itemGoal.kind).toBe("extract_data");
      if (drill.itemGoal.kind === "extract_data") {
        expect(drill.itemGoal.fields).toEqual(["name", "syntax", "description"]);
      }
    });

    it("10. StackOverflow TypeScript (multi-metric filter answers >= 5 and votes >= 50, sort votes desc)", () => {
      const prompt =
        "On Stack Overflow, search for 'typescript generics', sort by votes (highest first), and return top 10 questions with at least 5 answers and at least 50 votes, with columns title, votes, answers, and views.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(3);
      expect(goal.steps[1]?.id).toBe("english.sort_results");
      if (goal.steps[1]?.kind === "achieve_facts") {
        expect(goal.steps[1].inputBindings?.sortOption).toBe("votes (highest first)");
        expect(goal.steps[1].inputBindings?.sortDirection).toBe("desc");
      }
      const ext = goal.steps[2]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["title", "votes", "answers", "views"]);
      expect(ext.extraction?.rowLimit).toBe(10);
      expect(ext.extraction?.sort).toEqual({
        field: "votes",
        direction: "desc",
        applyInEnvironment: true
      });
      expect(ext.filter).toEqual({
        kind: "and",
        exprs: [
          {
            kind: "predicate",
            field: "answers",
            operator: "gte",
            value: { kind: "literal", value: 5 },
            unit: "answers",
            valueKind: "number"
          },
          {
            kind: "predicate",
            field: "votes",
            operator: "gte",
            value: { kind: "literal", value: 50 },
            unit: "votes",
            valueKind: "number"
          }
        ]
      });
    });

    it("11. OpenLibrary (search, top 10 books, explicit columns)", () => {
      const prompt =
        "On Open Library, search for 'distributed systems', and return top 10 books with columns title, author, first published, and editions.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["title", "author", "first_published", "editions"]);
      expect(ext.extraction?.rowLimit).toBe(10);
    });

    it("12. Lobste.rs (open active section, 2 pages, dedupe in page order, points/comments filters)", () => {
      const prompt =
        "On Lobste.rs, open 'active' section and return every story from the first 2 pages with at least 10 points and at least 3 comments, deduplicated in page order, with columns title, score, comments, and tags.";
      const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(result.ok, result.ok ? "ok" : `${result.code}: ${result.reason}`).toBe(true);
      if (!result.ok) return;
      const goal = goalSpecSchema.parse(result.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      const navStep = goal.steps[0]!;
      expect(navStep.kind).toBe("achieve_facts");
      if (navStep.kind === "achieve_facts") {
        expect(navStep.inputBindings?.navCategory).toBe("active");
        expect(navStep.inputBindings?.targetQuery).toBe("active");
        expect(navStep.inputBindings?.targetSection).toBe("active");
      }
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["title", "score", "comments", "tags"]);
      expect(ext.extraction?.batchLimit).toBe(2);
      expect(ext.extraction?.dedupeBy).toBe("all");
      expect(ext.extraction?.preserveOrder).toBe(true);
      expect(ext.filter).toEqual({
        kind: "and",
        exprs: [
          {
            kind: "predicate",
            field: "points",
            operator: "gte",
            value: { kind: "literal", value: 10 },
            unit: "points",
            valueKind: "number"
          },
          {
            kind: "predicate",
            field: "comments",
            operator: "gte",
            value: { kind: "literal", value: 3 },
            unit: "comments",
            valueKind: "number"
          }
        ]
      });
    });
  });

  describe("fail-closed coverage gate & unified grammar regression guards", () => {
    it("never miscompiles 'in page order' as purchase_item in grammar or plain-English compiler", async () => {
      const ambiguousOrderPrompt =
        "Return every item in page order grouped by quarter with summary notes";
      expect(compileGoalWithGrammar({ goal: ambiguousOrderPrompt })).toBeUndefined();
      const plain = compilePlainEnglishGoal({ text: ambiguousOrderPrompt, kb: v1Kb });
      expect(plain.ok).toBe(false);
      if (!plain.ok) {
        expect(["ambiguous", "unsupported_intent"]).toContain(plain.code);
      }

      // Ensure cached compiler delegates through the translator instead of returning purchase_item.
      let translatorCalled = 0;
      const compiler = createCachedGoalCompiler({
        translator: () => {
          translatorCalled += 1;
          return {
            id: "translated.fallback",
            kind: "extract_data",
            fields: ["item", "quarter", "notes"],
            extraction: { preserveOrder: true }
          };
        }
      });
      const compiled = await compiler.compile({ goal: ambiguousOrderPrompt });
      expect(translatorCalled).toBe(1);
      expect(compiled.source).toBe("translator");
      expect(compiled.goalSpec.id).toBe("translated.fallback");
    });

    it("fails closed on dropped secondary actions, aggregations, comparisons, and unparsed predicates", () => {
      const failClosedPrompts: readonly string[] = [
        "open settings, export logs, and email them to ops@example.org",
        "extract posts and compute the average score",
        "search for shoes and compare prices across two stores",
        "return all records that survived the audit last winter",
        "list repositories with unknown proprietary score xyz",
        "read rows and notify the manager if any exceed baseline"
      ];
      for (const prompt of failClosedPrompts) {
        const result = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
        expect(result.ok, `expected fail-closed on: "${prompt}"`).toBe(false);
        if (!result.ok) {
          expect(["ambiguous", "unsupported_intent"]).toContain(result.code);
        }
      }
    });

    it("rejects contradictory batch limits and contradictory generic metric bounds", () => {
      const conflictingBatch = compilePlainEnglishGoal({
        text: "Return posts from the first 2 pages (clicking More 4 times) with columns title, points.",
        kb: v1Kb
      });
      expect(conflictingBatch.ok).toBe(false);
      if (!conflictingBatch.ok) {
        expect(conflictingBatch.code).toBe("contradictory_constraints");
      }

      const conflictingMetric = compilePlainEnglishGoal({
        text: "Return posts with at least 50 points and at most 10 points with columns title, points.",
        kb: v1Kb
      });
      expect(conflictingMetric.ok).toBe(false);
      if (!conflictingMetric.ok) {
        expect(conflictingMetric.code).toBe("contradictory_constraints");
      }
    });
  });
});
