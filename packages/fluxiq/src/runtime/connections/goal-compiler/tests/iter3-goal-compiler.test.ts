import { describe, expect, it } from "vitest";
import { goalSpecSchema } from "@fluxiq/contracts/connections";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { compileGoalWithGrammar, compilePlainEnglishGoal } from "../index.ts";

describe("Iteration 3 real-human goal compiler coverage & miscompilation guards", () => {
  const v1Kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1]);

  describe("All 12 real-world human phrasing patterns from real-web-tasks.mjs", () => {
    it("1. hn-show-2pages -> sequence(navigate_section -> extract_data) with batchLimit=2, points>=20, comments>=5, dedupe, preserveOrder", () => {
      const prompt =
        "On Hacker News, open the 'show' (Show HN) section from the top navigation, go through the first 2 pages of Show HN posts (clicking More once to reach page 2, and stopping after page 2), and return every post that has at least 20 points and at least 5 comments, deduplicated in page order, as a table with columns title, points, comments, and url.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.latchCompleted).toBe(true);
      expect(goal.steps).toHaveLength(2);
      expect(goal.inputBindings?.navCategory).toBeUndefined();
      expect(goal.inputBindings?.targetQuery).toBeUndefined();
      const nav = goal.steps[0]!;
      expect(nav.kind).toBe("achieve_facts");
      if (nav.kind === "achieve_facts") {
        expect(nav.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "show" }] });
        expect(nav.inputBindings?.navCategory).toBe("show");
        expect(nav.inputBindings?.targetQuery).toBe("show");
        expect(nav.inputBindings?.targetSection).toBe("show");
        expect(nav.inputBindings?.sectionLabel).toBe("Show HN");
      }
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["title", "points", "comments", "url"]);
      expect(ext.extraction?.batchLimit).toBe(2);
      expect(ext.extraction?.dedupeBy).toBe("all");
      expect(ext.extraction?.preserveOrder).toBe(true);
      expect(ext.filter).toEqual({
        kind: "and",
        exprs: [
          { kind: "predicate", field: "points", operator: "gte", value: { kind: "literal", value: 20 }, unit: "points", valueKind: "number" },
          { kind: "predicate", field: "comments", operator: "gte", value: { kind: "literal", value: 5 }, unit: "comments", valueKind: "number" }
        ]
      });
    });

    it("2. hn-top-stories -> extract_data with sourceHint, pairing hint trace, and exact columns", () => {
      const prompt =
        "On Hacker News front page, extract the top stories from the main story list (combining each story title row with its matching subtext row) and return a table with columns title, points, author, comments, and url.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("extract_data");
      if (goal.kind !== "extract_data") return;
      expect(goal.fields).toEqual(["title", "points", "author", "comments", "url"]);
      expect(goal.extraction?.sourceHint).toBe("main story list");
      expect(goal.extraction?.batchLimit).toBe(1);
      expect(res.trace.some((t) => t.startsWith("extract:pairing_hint="))).toBe(true);
    });

    it("3. wiki-apollo-missions -> sequence(search -> nav -> extract_data) with matches_concept, De Morgan NOT(OR(...)), chronological order, camelCase launchDate", () => {
      const prompt =
        "On Wikipedia, search for 'Apollo program', open the Apollo program article, find the table of crewed Apollo missions, and return every crewed mission that landed on the Moon (excluding Earth-orbit and lunar-orbit-only missions), in chronological order, as a table with columns mission, launchDate, crew, and duration.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.steps).toHaveLength(3);
      expect(goal.inputBindings?.searchQuery).toBeUndefined();
      expect(goal.inputBindings?.targetQuery).toBeUndefined();
      expect(goal.inputBindings?.navCategory).toBeUndefined();
      const searchStep = goal.steps[0]!;
      expect(searchStep.kind).toBe("achieve_facts");
      if (searchStep.kind === "achieve_facts") {
        expect(searchStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "search_results" }] });
        expect(searchStep.inputBindings?.searchQuery).toBe("Apollo program");
        expect(searchStep.inputBindings?.targetQuery).toBe("Apollo program");
      }
      const navStep = goal.steps[1]!;
      expect(navStep.kind).toBe("achieve_facts");
      if (navStep.kind === "achieve_facts") {
        expect(navStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "apollo_program" }] });
        expect(navStep.inputBindings?.navCategory).toBe("Apollo program");
        expect(navStep.inputBindings?.targetQuery).toBe("Apollo program");
        expect(navStep.inputBindings?.targetSection).toBe("apollo_program");
      }
      const ext = goal.steps[2]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["mission", "launchDate", "crew", "duration"]);
      expect(ext.extraction?.sourceHint).toBe("crewed Apollo missions");
      expect(ext.extraction?.preserveOrder).toBe(true);
      expect(ext.filter).toEqual({
        kind: "and",
        exprs: [
          {
            kind: "not",
            expr: {
              kind: "or",
              exprs: [
                { kind: "predicate", field: "label", operator: "contains", value: { kind: "literal", value: "Earth-orbit" }, valueKind: "text" },
                { kind: "predicate", field: "label", operator: "contains", value: { kind: "literal", value: "lunar-orbit-only" }, valueKind: "text" }
              ]
            }
          },
          {
            kind: "predicate",
            field: "label",
            operator: "matches_concept",
            value: { kind: "literal", value: "landed on the Moon" },
            valueKind: "text"
          }
        ]
      });
    });

    it("4. osrs-wiki-quests -> extract_data with exact questPoints column and questPoints >= 1 aligned filter", () => {
      const prompt =
        "On the Old School RuneScape Wiki quests list page, extract quests from the quest table as a table with columns name, difficulty, length, and questPoints, keeping quests worth at least 1 quest point.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("extract_data");
      if (goal.kind !== "extract_data") return;
      expect(goal.fields).toEqual(["name", "difficulty", "length", "questPoints"]);
      expect(goal.extraction?.sourceHint).toBe("quest table");
      expect(goal.filter).toEqual({
        kind: "predicate",
        field: "questPoints",
        operator: "gte",
        value: { kind: "literal", value: 1 },
        unit: "quest_point",
        valueKind: "number"
      });
    });

    it("5. arxiv-agents-2pages -> sequence (NEVER purchase_item!), searchScope=all_fields, sort desc, batchLimit=2, OR filter, dedupe, preserveOrder, submittedDate", () => {
      const prompt =
        "On arXiv, search for 'browser automation agent' in All fields, sort the results by Submission date (newest first), and go through the first 2 pages of search results (stopping after page 2). Return every paper from those 2 pages whose title or abstract mentions 'web' or 'browser' (case-insensitive), deduplicated in result order, as a table with columns id, title, authors, and submittedDate.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.id).not.toBe("english.purchase_item");
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.steps).toHaveLength(3);
      expect(goal.inputBindings?.searchQuery).toBeUndefined();
      expect(goal.inputBindings?.sortOption).toBeUndefined();
      const searchStep = goal.steps[0]!;
      expect(searchStep.kind).toBe("achieve_facts");
      if (searchStep.kind === "achieve_facts") {
        expect(searchStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "search_results" }] });
        expect(searchStep.inputBindings?.searchQuery).toBe("browser automation agent");
        expect(searchStep.inputBindings?.targetQuery).toBe("browser automation agent");
        expect(searchStep.inputBindings?.searchScope).toBe("all_fields");
      }
      const sortStep = goal.steps[1]!;
      expect(sortStep.kind).toBe("achieve_facts");
      expect(sortStep.id).toBe("english.sort_results");
      if (sortStep.kind === "achieve_facts") {
        expect(sortStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "sorted_results" }] });
        expect(sortStep.inputBindings?.sortOption).toBe("Submission date (newest first)");
        expect(sortStep.inputBindings?.sortDirection).toBe("desc");
      }
      const ext = goal.steps[2]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["id", "title", "authors", "submittedDate"]);
      expect(ext.extraction?.batchLimit).toBe(2);
      expect(ext.extraction?.dedupeBy).toBe("all");
      expect(ext.extraction?.preserveOrder).toBe(true);
      expect(ext.extraction?.sort).toEqual({
        field: "submission_date",
        direction: "desc",
        applyInEnvironment: true
      });
      expect(ext.filter).toEqual({
        kind: "or",
        exprs: [
          { kind: "predicate", field: "title", operator: "contains", value: { kind: "literal", value: "web" }, targetFields: ["title", "abstract"], valueKind: "text" },
          { kind: "predicate", field: "title", operator: "contains", value: { kind: "literal", value: "browser" }, targetFields: ["title", "abstract"], valueKind: "text" }
        ]
      });
    });

    it("6. github-search-playwright -> extract_data on repeating cards", () => {
      const prompt =
        "On this GitHub repository search results page, extract the repeating repository result cards and return a table with columns repo, description, language, and stars.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("extract_data");
      if (goal.kind !== "extract_data") return;
      expect(goal.fields).toEqual(["repo", "description", "language", "stars"]);
      expect(goal.extraction?.batchLimit).toBe(1);
    });

    it("7. pypi-search-2pages -> sequence (NEVER publish_content!), batchLimit=2, possessive columns + optionalFields=['release_date']", () => {
      const prompt =
        "On PyPI, search for 'fastapi' and extract the package listings across the first 2 pages of search results, returning each package's name, version, release date if shown, and summary description.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.id).not.toBe("english.publish_content");
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      const searchStep = goal.steps[0]!;
      expect(searchStep.kind).toBe("achieve_facts");
      if (searchStep.kind === "achieve_facts") {
        expect(searchStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "search_results" }] });
        expect(searchStep.inputBindings?.searchQuery).toBe("fastapi");
        expect(searchStep.inputBindings?.targetQuery).toBe("fastapi");
      }
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.extraction?.batchLimit).toBe(2);
      expect(ext.fields).toEqual(["name", "version", "release_date", "summary_description"]);
      expect(ext.extraction?.optionalFields).toEqual(["release_date"]);
    });

    it("8. crates-io-async -> sequence(search -> sort -> extract_data) with canonical sortOption", () => {
      const prompt =
        "On crates.io, search for 'async', sort the results by Downloads, and extract the crate cards as a table with columns name, version, downloads, and description.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.steps).toHaveLength(3);
      const searchStep = goal.steps[0]!;
      expect(searchStep.kind).toBe("achieve_facts");
      if (searchStep.kind === "achieve_facts") {
        expect(searchStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "search_results" }] });
        expect(searchStep.inputBindings?.searchQuery).toBe("async");
        expect(searchStep.inputBindings?.targetQuery).toBe("async");
      }
      const sortStep = goal.steps[1]!;
      expect(sortStep.kind).toBe("achieve_facts");
      expect(sortStep.id).toBe("english.sort_results");
      if (sortStep.kind === "achieve_facts") {
        expect(sortStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "sorted_results" }] });
        expect(sortStep.inputBindings?.sortOption).toBe("Downloads");
        expect(sortStep.inputBindings?.sortDirection).toBeUndefined();
      }
      const ext = goal.steps[2]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.fields).toEqual(["name", "version", "downloads", "description"]);
      expect(ext.extraction?.batchLimit).toBe(1);
      expect(ext.extraction?.sort).toEqual({
        field: "downloads",
        direction: "asc",
        applyInEnvironment: true
      });
    });

    it("9. mdn-array-drilldown -> for_each with limit=5, returnToSource=true, exact table columns", () => {
      const prompt =
        "On the MDN JavaScript Array reference page, collect the first 5 Array instance methods, open each linked method page to read its opening summary, and return a table with columns method, summary, and url.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("for_each");
      if (goal.kind !== "for_each") return;
      expect(goal.limit).toBe(5);
      expect(goal.returnToSource).toBe(true);
      expect(goal.source.extraction?.rowLimit).toBe(5);
      expect(goal.itemGoal.kind).toBe("extract_data");
      if (goal.itemGoal.kind === "extract_data") {
        expect(goal.itemGoal.fields).toEqual(["method", "summary", "url"]);
      }
    });

    it("10. so-typescript-votes -> extract_data preserving trailing 'sorted by votes' from leading framing", () => {
      const prompt =
        "On this Stack Overflow TypeScript questions page sorted by votes, extract the question cards as a table with columns title, votes, answers, views, tags, and url.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("extract_data");
      if (goal.kind !== "extract_data") return;
      expect(goal.fields).toEqual(["title", "votes", "answers", "views", "tags", "url"]);
      expect(goal.extraction?.batchLimit).toBe(1);
      expect(goal.extraction?.sort).toEqual({
        field: "votes",
        direction: "asc",
        applyInEnvironment: true
      });
    });

    it("11. openlibrary-search -> sequence(search -> extract_data) with batchLimit=2 and firstPublished", () => {
      const prompt =
        "On Open Library, search for 'Clean Code', go through the first 2 pages of search results, and extract the books as a table with columns title, author, firstPublished, and editions.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      const searchStep = goal.steps[0]!;
      expect(searchStep.kind).toBe("achieve_facts");
      if (searchStep.kind === "achieve_facts") {
        expect(searchStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "search_results" }] });
        expect(searchStep.inputBindings?.searchQuery).toBe("Clean Code");
        expect(searchStep.inputBindings?.targetQuery).toBe("Clean Code");
      }
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.extraction?.batchLimit).toBe(2);
      expect(ext.fields).toEqual(["title", "author", "firstPublished", "editions"]);
    });

    it("12. lobsters-newest-2pages -> sequence(nav -> extract_data) with batchLimit=2 and score >= 5", () => {
      const prompt =
        "On Lobsters, open the 'Newest' section from the navigation, go through the first 2 pages, and return every story with score at least 5 as a table with columns title, score, comments, domain, tags, and url.";
      const res = compilePlainEnglishGoal({ text: prompt, kb: v1Kb });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      const navStep = goal.steps[0]!;
      expect(navStep.kind).toBe("achieve_facts");
      if (navStep.kind === "achieve_facts") {
        expect(navStep.facts[0]?.atom).toEqual({ predicate: "view_state", args: [{ kind: "literal", value: "newest" }] });
        expect(navStep.inputBindings?.navCategory).toBe("Newest");
        expect(navStep.inputBindings?.targetQuery).toBe("Newest");
        expect(navStep.inputBindings?.targetSection).toBe("newest");
      }
      const ext = goal.steps[1]!;
      expect(ext.kind).toBe("extract_data");
      if (ext.kind !== "extract_data") return;
      expect(ext.extraction?.batchLimit).toBe(2);
      expect(ext.fields).toEqual(["title", "score", "comments", "domain", "tags", "url"]);
      expect(ext.filter).toEqual({
        kind: "predicate",
        field: "score",
        operator: "gte",
        value: { kind: "literal", value: 5 },
        valueKind: "number"
      });
    });
  });

  describe("Domain-neutral non-web equivalents", () => {
    it("compiles desktop/mobile/ERP inventory, ticket, and catalog instructions identically", () => {
      const ticketRes = compilePlainEnglishGoal({
        text: "On this Desktop Ticket Manager queue screen sorted by priority, extract the repeating ticket cards from the main queue list (combining each header row with its matching status row) as a table with columns ticketId, summary, priority, and assignee.",
        kb: v1Kb
      });
      expect(ticketRes.ok, ticketRes.ok ? "ok" : `${ticketRes.code}: ${ticketRes.reason}`).toBe(true);
      if (ticketRes.ok && ticketRes.goal.kind === "extract_data") {
        expect(ticketRes.goal.fields).toEqual(["ticketId", "summary", "priority", "assignee"]);
        expect(ticketRes.goal.extraction?.sort?.field).toBe("priority");
        expect(ticketRes.goal.extraction?.sourceHint).toBe("main queue list");
      }

      const warehouseRes = compilePlainEnglishGoal({
        text: "On Warehouse Console, search for 'valve assembly' in All fields, go through the first 3 batches (stopping after batch 3), and return every item with stock at least 10 (excluding damaged and recalled items), returning each item's sku, stock, release date if shown, and location.",
        kb: v1Kb
      });
      expect(warehouseRes.ok, warehouseRes.ok ? "ok" : `${warehouseRes.code}: ${warehouseRes.reason}`).toBe(true);
      if (warehouseRes.ok && warehouseRes.goal.kind === "sequence") {
        expect(warehouseRes.goal.id).not.toBe("english.publish_content");
        const ext = warehouseRes.goal.steps[1]!;
        expect(ext.kind).toBe("extract_data");
        if (ext.kind === "extract_data") {
          expect(ext.extraction?.batchLimit).toBe(3);
          expect(ext.fields).toEqual(["sku", "stock", "release_date", "location"]);
          expect(ext.extraction?.optionalFields).toEqual(["release_date"]);
        }
      }

      const courseRes = compilePlainEnglishGoal({
        text: "On the University Catalog courses list view, extract courses from the course table as a table with columns code, title, and creditHours, keeping courses worth at least 3 credit hours.",
        kb: v1Kb
      });
      expect(courseRes.ok, courseRes.ok ? "ok" : `${courseRes.code}: ${courseRes.reason}`).toBe(true);
      if (courseRes.ok && courseRes.goal.kind === "extract_data") {
        expect(courseRes.goal.fields).toEqual(["code", "title", "creditHours"]);
        expect(courseRes.goal.filter).toEqual({
          kind: "predicate",
          field: "creditHours",
          operator: "gte",
          value: { kind: "literal", value: 3 },
          unit: "credit_hours",
          valueKind: "number"
        });
      }

      const drillRes = compilePlainEnglishGoal({
        text: "On the Mobile Field App directory panel, collect the first 4 inspection templates, open each linked template entry to read its opening checklist, and return a table with columns template, checklist, and code.",
        kb: v1Kb
      });
      expect(drillRes.ok, drillRes.ok ? "ok" : `${drillRes.code}: ${drillRes.reason}`).toBe(true);
      if (drillRes.ok && drillRes.goal.kind === "for_each") {
        expect(drillRes.goal.limit).toBe(4);
        expect(drillRes.goal.returnToSource).toBe(true);
        expect(drillRes.goal.itemGoal.kind).toBe("extract_data");
        if (drillRes.goal.itemGoal.kind === "extract_data") {
          expect(drillRes.goal.itemGoal.fields).toEqual(["template", "checklist", "code"]);
        }
      }
    });
  });

  describe("Contradiction and miscompilation safety checks", () => {
    it("rejects mismatched stop-after-page and advance counts", () => {
      const mismatched = compilePlainEnglishGoal({
        text: "On Catalog, go through the first 2 pages (clicking More once to reach page 3, and stopping after page 3), and return items with columns id, title.",
        kb: v1Kb
      });
      expect(mismatched.ok).toBe(false);
      if (!mismatched.ok) {
        expect(mismatched.code).toBe("contradictory_constraints");
      }
    });

    it("never lets 'release date' or 'in result order' trigger publish_content or purchase_item, while keeping real lasting verbs gated", () => {
      const releaseExtract = compileGoalWithGrammar({
        goal: "Extract items returning each item's name, release date if shown, and status."
      });
      expect(releaseExtract?.kind).toBe("extract_data");

      const realPublish = compilePlainEnglishGoal({
        text: "Extract the draft list and publish this report",
        kb: v1Kb
      });
      expect(realPublish.ok).toBe(true);
      if (realPublish.ok) {
        expect(realPublish.goal.id).toBe("english.publish_content");
        expect(realPublish.goal.inputBindings?.lastingIntent).toBe(true);
      }

      const realDelete = compilePlainEnglishGoal({
        text: "Extract the accounts and delete the project",
        kb: v1Kb
      });
      expect(realDelete.ok).toBe(true);
      if (realDelete.ok) {
        expect(realDelete.goal.id).toBe("english.delete_resource");
        expect(realDelete.goal.inputBindings?.lastingIntent).toBe(true);
      }
    });

    it("splits 'and sort the results by ...' without a comma into a latched 3-step sequence", () => {
      const res = compilePlainEnglishGoal({
        text: "On Catalog, search for 'async' and sort the results by Downloads and extract the cards as a table with columns name, version, and downloads.",
        kb: v1Kb
      });
      expect(res.ok, res.ok ? "ok" : `${res.code}: ${res.reason}`).toBe(true);
      if (!res.ok) return;
      const goal = goalSpecSchema.parse(res.goal);
      expect(goal.kind).toBe("sequence");
      if (goal.kind !== "sequence") return;
      expect(goal.steps).toHaveLength(3);
      expect(goal.steps[0]?.id).toBe("english.search_catalog");
      expect(goal.steps[1]?.id).toBe("english.sort_results");
      if (goal.steps[1]?.kind === "achieve_facts") {
        expect(goal.steps[1].facts[0]?.atom).toEqual({
          predicate: "view_state",
          args: [{ kind: "literal", value: "sorted_results" }]
        });
        expect(goal.steps[1].inputBindings?.sortOption).toBe("Downloads");
      }
      expect(goal.steps[2]?.kind).toBe("extract_data");
      if (goal.steps[2]?.kind === "extract_data") {
        expect(goal.steps[2].extraction?.batchLimit).toBe(1);
      }
    });

    it("defaults single-batch extract_data to batchLimit=1 while keeping explicit multi-page and unbounded pagination intact", () => {
      const single = compilePlainEnglishGoal({
        text: "Extract the repository cards as a table with columns name, stars, and language.",
        kb: v1Kb
      });
      expect(single.ok, single.ok ? "ok" : `${single.code}: ${single.reason}`).toBe(true);
      if (single.ok && single.goal.kind === "extract_data") {
        expect(single.goal.extraction?.batchLimit).toBe(1);
      }

      const explicitN = compilePlainEnglishGoal({
        text: "Extract posts across the first 3 pages with columns title, points.",
        kb: v1Kb
      });
      expect(explicitN.ok, explicitN.ok ? "ok" : `${explicitN.code}: ${explicitN.reason}`).toBe(true);
      if (explicitN.ok && explicitN.goal.kind === "extract_data") {
        expect(explicitN.goal.extraction?.batchLimit).toBe(3);
      }

      for (const unboundedPrompt of [
        "Extract stories across all pages with columns title, points.",
        "Return every post from every page with columns title, points.",
        "Extract stories across pages with columns title, points.",
        "Extract stories from multiple pages with columns title, points.",
        "Extract stories, paginate through results, with columns title, points.",
        "Extract stories and scroll for more with columns title, points."
      ]) {
        const res = compilePlainEnglishGoal({ text: unboundedPrompt, kb: v1Kb });
        expect(res.ok, `${unboundedPrompt}: ${res.ok ? "ok" : `${res.code}: ${res.reason}`}`).toBe(true);
        if (res.ok && res.goal.kind === "extract_data") {
          expect(res.goal.extraction?.batchLimit, unboundedPrompt).toBeUndefined();
        }
      }
    });
  });
});
