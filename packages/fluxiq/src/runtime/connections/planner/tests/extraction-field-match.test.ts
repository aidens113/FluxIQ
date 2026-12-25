import { defineEnvironment, z } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { buildFieldAliasIndex } from "../constraints.ts";
import {
  normalizeNumericValueForPredicate,
  resolveRecordFieldValue
} from "../extraction-field-match.ts";

const NEUTRAL_ENV = defineEnvironment({
  id: "test-field-match-env",
  title: "Neutral Field Match Test Env",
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

function buildGlobalAliasIndex() {
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], NEUTRAL_ENV);
  return buildFieldAliasIndex({ kb });
}

describe("planner/extraction-field-match", () => {
  it("resolves expanded L1 field_alias facts for title and published_at", () => {
    const aliasIndex = buildGlobalAliasIndex();

    const titleRecord = { title: "fluxiq/connections-core" };
    for (const alias of ["repo", "repository", "package", "project", "crate", "mission", "method"]) {
      expect(resolveRecordFieldValue(titleRecord, alias, aliasIndex)).toEqual({
        found: true,
        key: "title",
        value: "fluxiq/connections-core"
      });
    }

    const publishedRecord = { published_at: "2026-12-22" };
    for (const alias of ["launch_date", "launchDate", "first_published", "firstPublished"]) {
      expect(resolveRecordFieldValue(publishedRecord, alias, aliasIndex)).toEqual({
        found: true,
        key: "published_at",
        value: "2026-12-22"
      });
    }
  });

  it("matches author/creator via companion profile address in Tier 4", () => {
    const aliasIndex = buildGlobalAliasIndex();

    const feedRecord = {
      item_title: "Deterministic Symbolic Extraction",
      subline_a_0: "3 hours ago",
      subline_a_0_url: "https://example.org/item?id=9912",
      subline_a_1: "alice",
      subline_a_1_url: "https://example.org/user?id=alice",
      subline_a_2: "47 comments",
      subline_a_2_url: "https://example.org/item?id=9912#comments"
    };

    expect(resolveRecordFieldValue(feedRecord, "author", aliasIndex)).toEqual({
      found: true,
      key: "subline_a_1",
      value: "alice"
    });
    expect(resolveRecordFieldValue(feedRecord, "creator", aliasIndex).value).toBe("alice");
    expect(resolveRecordFieldValue(feedRecord, "username", aliasIndex).value).toBe("alice");

    // Supports normalized camelCase companion address keys and diverse profile path shapes.
    expect(
      resolveRecordFieldValue(
        {
          entryByline: "Dr. Jane Doe",
          entryBylineHref: "https://example.org/authors/jane-doe"
        },
        "author",
        aliasIndex
      )
    ).toEqual({
      found: true,
      key: "entryByline",
      value: "Dr. Jane Doe"
    });

    for (const profileAddress of [
      "https://example.org/users/bob",
      "https://example.org/profile/bob",
      "https://example.org/people/bob",
      "https://example.org/u/bob",
      "https://example.org/@bob"
    ]) {
      expect(
        resolveRecordFieldValue(
          { col_a: "bob", col_a_link: profileAddress },
          "owner",
          aliasIndex
        ).value
      ).toBe("bob");
    }

    // Rejects action addresses, numeric-only labels, >60-char text, and address-only records.
    expect(
      resolveRecordFieldValue(
        {
          col_0: "12345",
          col_0_url: "https://example.org/users/12345",
          col_1: "Report abuse",
          col_1_url: "https://example.org/report?user=alice",
          col_2: "This string is deliberately much longer than sixty characters so it is not a short creator handle.",
          col_2_url: "https://example.org/profile/long"
        },
        "author",
        aliasIndex
      ).found
    ).toBe(false);

    expect(
      resolveRecordFieldValue(
        { author_href: "https://example.org/users/ada", author_src: "https://example.org/avatar.png" },
        "author",
        aliasIndex
      ).found
    ).toBe(false);
  });

  it("matches repo via title alias and description via prose-column fallback distinct from title", () => {
    const aliasIndex = buildGlobalAliasIndex();

    const repoRecord = {
      title: "org/deterministic-symbolic-planner-engine",
      col_highlight_0: "symbolic",
      col_p: "A deterministic domain-neutral symbolic engine for multi-column structured extraction.",
      col_p_all_lines:
        "A deterministic domain-neutral symbolic engine for multi-column structured extraction.",
      card_all_lines:
        "org/deterministic-symbolic-planner-engine\nA deterministic domain-neutral symbolic engine for multi-column structured extraction.\n4.2k stars",
      col_stars: "4.2k"
    };

    expect(resolveRecordFieldValue(repoRecord, "repo", aliasIndex)).toEqual({
      found: true,
      key: "title",
      value: "org/deterministic-symbolic-planner-engine"
    });

    // Prefers base key `col_p` over `_all_lines` duplicate and card concatenation, distinct from `title`.
    expect(resolveRecordFieldValue(repoRecord, "description", aliasIndex)).toEqual({
      found: true,
      key: "col_p",
      value: "A deterministic domain-neutral symbolic engine for multi-column structured extraction."
    });
    expect(resolveRecordFieldValue(repoRecord, "summary", aliasIndex).key).toBe("col_p");
    expect(resolveRecordFieldValue(repoRecord, "abstract", aliasIndex).key).toBe("col_p");

    // Never returns the primary title as description even when the title itself is >=4 words and >=24 chars.
    const titleOnlyRecord = {
      title: "A Long Multi Word Primary Title Exceeding Twenty Four Chars",
      col_short: "Three short words",
      col_num: "12345678901234567890123456"
    };
    expect(resolveRecordFieldValue(titleOnlyRecord, "description", aliasIndex).found).toBe(false);

    // Falls back to `_all_lines` when no non-`_all_lines` prose column exists.
    const allLinesOnlyRecord = {
      title: "org/sample",
      body_all_lines: "Only available prose overview stored inside an all lines entry."
    };
    expect(resolveRecordFieldValue(allLinesOnlyRecord, "overview", aliasIndex)).toEqual({
      found: true,
      key: "body_all_lines",
      value: "Only available prose overview stored inside an all lines entry."
    });
  });

  it("matches structured identifiers and dates/years via Tier 4 fallbacks", () => {
    const aliasIndex = buildGlobalAliasIndex();

    const paperRecord = {
      col_0: "arXiv:2612.36825",
      col_0_url: "https://example.org/abs/2612.36825",
      title: "Deterministic Multi-Column Record Resolution",
      col_meta_1: "Updated Oct 6, 2026",
      col_meta_2: "Submitted 22 December, 2026; originally announced December 2026.",
      col_meta_3: "We present a deterministic symbolic extraction framework for structured records."
    };

    expect(resolveRecordFieldValue(paperRecord, "id", aliasIndex)).toEqual({
      found: true,
      key: "col_0",
      value: "arXiv:2612.36825"
    });
    expect(resolveRecordFieldValue(paperRecord, "identifier", aliasIndex).value).toBe("arXiv:2612.36825");

    // Prefers entry containing requested prefix token `submitted` over other dates.
    expect(resolveRecordFieldValue(paperRecord, "submittedDate", aliasIndex)).toEqual({
      found: true,
      key: "col_meta_2",
      value: "Submitted 22 December, 2026; originally announced December 2026."
    });
    expect(resolveRecordFieldValue(paperRecord, "updatedAt", aliasIndex)).toEqual({
      found: true,
      key: "col_meta_1",
      value: "Updated Oct 6, 2026"
    });

    // Supports other structured identifiers and ignores plain org/repo names.
    expect(
      resolveRecordFieldValue({ col_a: "org/repo", col_b: "RFC-9110" }, "code", aliasIndex).value
    ).toBe("RFC-9110");
    expect(
      resolveRecordFieldValue({ col_a: "CVE-2026-1234" }, "id", aliasIndex).value
    ).toBe("CVE-2026-1234");
    expect(
      resolveRecordFieldValue({ col_a: "org/repo" }, "id", aliasIndex).found
    ).toBe(false);

    // Date-value fallback supports day-month-year, month-day-year, and prefix preference for launch/release.
    const missionRecord = {
      col_1: "Updated Oct 6, 2026",
      col_2: "Launched 27 February 2002"
    };
    expect(resolveRecordFieldValue(missionRecord, "launchDate", aliasIndex)).toEqual({
      found: true,
      key: "col_2",
      value: "Launched 27 February 2002"
    });

    // 4-digit year fallback activates for `first_published` and `year`, not for generic `date` / `submittedDate`.
    const bookRecord = {
      title: "The Pragmatic Architect",
      col_1: "1998"
    };
    expect(resolveRecordFieldValue(bookRecord, "first_published", aliasIndex)).toEqual({
      found: true,
      key: "col_1",
      value: "1998"
    });
    expect(resolveRecordFieldValue(bookRecord, "year", aliasIndex)).toEqual({
      found: true,
      key: "col_1",
      value: "1998"
    });
    expect(resolveRecordFieldValue(bookRecord, "submittedDate", aliasIndex).found).toBe(false);
    expect(resolveRecordFieldValue(bookRecord, "date", aliasIndex).found).toBe(false);
  });

  it("preserves existing numeric, address, alias, and value-label matching behavior", () => {
    const aliasIndex = buildGlobalAliasIndex();

    const record = {
      td_3_titleline_a_url: "https://example.org/articles/42",
      td_3_span_titleline_a: "Deterministic Symbolic Planner",
      td_subtext_subline_score: "142 points",
      td_subtext_subline_a_2: "47 comments",
      action_col: "https://example.org/vote?id=42&how=up",
      quest_note: "Requires 3 quest points"
    };

    expect(resolveRecordFieldValue(record, "title", aliasIndex)).toEqual({
      found: true,
      key: "td_3_span_titleline_a",
      value: "Deterministic Symbolic Planner"
    });
    expect(resolveRecordFieldValue(record, "url", aliasIndex)).toEqual({
      found: true,
      key: "td_3_titleline_a_url",
      value: "https://example.org/articles/42"
    });
    expect(resolveRecordFieldValue(record, "points", aliasIndex).value).toBe("142 points");
    expect(resolveRecordFieldValue(record, "comments", aliasIndex).value).toBe("47 comments");
    expect(resolveRecordFieldValue(record, "questPoints", aliasIndex).value).toBe("3 quest points");

    // Non-action address fallback still skips action links.
    expect(
      resolveRecordFieldValue(
        { col_0: "https://example.org/vote?id=1", col_1: "https://example.org/posts/1" },
        "link",
        aliasIndex
      )
    ).toEqual({
      found: true,
      key: "col_1",
      value: "https://example.org/posts/1"
    });

    // Numeric normalization preserves dates/durations/typed metrics and parses plain formatted numbers.
    expect(
      normalizeNumericValueForPredicate("~1,500+", { operator: "gte" }, 1000)
    ).toBe(1500);
    expect(
      normalizeNumericValueForPredicate("Score: 1,500+", { operator: "gte" }, 1000)
    ).toBe("Score: 1,500+");
    expect(
      normalizeNumericValueForPredicate("2026-12-22", { operator: "gte" }, 2025)
    ).toBe("2026-12-22");
    expect(
      normalizeNumericValueForPredicate("47 comments", { operator: "gt" }, 10)
    ).toBe("47 comments");
  });

  it("applies value-aware address-suffix guarding and expanded score/vote aliases", () => {
    const aliasIndex = buildGlobalAliasIndex();

    const repoRecord = {
      "div_search-title_title_a_link": "owner/repo-name",
      "search-title_title_a_link_url": "https://example.org/owner/repo-name"
    };
    expect(resolveRecordFieldValue(repoRecord, "repo", aliasIndex)).toEqual({
      found: true,
      key: "div_search-title_title_a_link",
      value: "owner/repo-name"
    });
    expect(resolveRecordFieldValue(repoRecord, "link", aliasIndex)).toEqual({
      found: true,
      key: "search-title_title_a_link_url",
      value: "https://example.org/owner/repo-name"
    });

    const microformatRecord = {
      "item_h2_link_a_u-url": "Systems Engineering Notes",
      "item_h2_link_a_u-url_url": "https://example.org/notes",
      item_voters_a_upvoter_number: "14",
      item_ul_tags_li_1_a_tag_rust: "rust"
    };
    expect(resolveRecordFieldValue(microformatRecord, "title", aliasIndex)).toEqual({
      found: true,
      key: "item_h2_link_a_u-url",
      value: "Systems Engineering Notes"
    });
    expect(resolveRecordFieldValue(microformatRecord, "url", aliasIndex)).toEqual({
      found: true,
      key: "item_h2_link_a_u-url_url",
      value: "https://example.org/notes"
    });
    expect(resolveRecordFieldValue(microformatRecord, "score", aliasIndex)).toEqual({
      found: true,
      key: "item_voters_a_upvoter_number",
      value: "14"
    });
    expect(resolveRecordFieldValue(microformatRecord, "tags", aliasIndex)).toEqual({
      found: true,
      key: "item_ul_tags_li_1_a_tag_rust",
      value: "rust"
    });

    // Rejects relative-path address values while allowing plain human text in address-suffixed Tier-4 columns.
    expect(
      resolveRecordFieldValue(
        { title_link: "/owner/repo-name", title_url: "https://example.org/owner/repo-name" },
        "title",
        aliasIndex
      ).found
    ).toBe(false);

    const tier4AddressSuffixedRecord = {
      byline_a_link: "alice",
      byline_a_link_url: "https://example.org/users/alice",
      subline_a_link: "19 comments",
      subline_a_link_url: "https://example.org/item/1#comments"
    };
    expect(resolveRecordFieldValue(tier4AddressSuffixedRecord, "author", aliasIndex)).toEqual({
      found: true,
      key: "byline_a_link",
      value: "alice"
    });
    expect(resolveRecordFieldValue(tier4AddressSuffixedRecord, "comments", aliasIndex)).toEqual({
      found: true,
      key: "subline_a_link",
      value: "19 comments"
    });
  });

  it("matches duration/runtime/elapsed/length via Tier-4 duration-value fallback", () => {
    const aliasIndex = buildGlobalAliasIndex();

    const missionRow = {
      Mission: "Apollo 11",
      Date: "July 16-24, 1969",
      Crew: "Neil Armstrong, Buzz Aldrin, Michael Collins",
      Summary: "First landing, in Tranquility Base, Sea of Tranquility. Surface EVA: 2h 31m."
    };
    expect(resolveRecordFieldValue(missionRow, "duration", aliasIndex)).toEqual({
      found: true,
      key: "Summary",
      value: "2h 31m"
    });
    expect(resolveRecordFieldValue(missionRow, "mission_duration", aliasIndex).value).toBe("2h 31m");

    expect(
      resolveRecordFieldValue({ title: "Flight Alpha", notes: "Total stay: 8 days" }, "elapsed", aliasIndex)
    ).toEqual({
      found: true,
      key: "notes",
      value: "8 days"
    });
    expect(
      resolveRecordFieldValue({ title: "Session 1", details: "Recorded talk (45 min)" }, "runtime", aliasIndex)
    ).toEqual({
      found: true,
      key: "details",
      value: "45 min"
    });
    expect(
      resolveRecordFieldValue({ title: "Mission Log", info: "Total flight time 195 hours" }, "length", aliasIndex)
    ).toEqual({
      found: true,
      key: "info",
      value: "195 hours"
    });

    // Prefers non-title, non-_all_lines cells when multiple cells contain durations.
    expect(
      resolveRecordFieldValue(
        {
          title: "12 hours in orbit",
          card_all_lines: "12 hours in orbit\nFlight lasted 3d 4h 22m",
          notes: "Flight lasted 3d 4h 22m"
        },
        "duration",
        aliasIndex
      )
    ).toEqual({
      found: true,
      key: "notes",
      value: "3d 4h 22m"
    });

    // Ignores relative ages and address values containing duration-like tokens.
    expect(
      resolveRecordFieldValue(
        {
          title: "Recent update",
          age: "3 hours ago",
          url: "https://example.org/runs/2h"
        },
        "duration",
        aliasIndex
      ).found
    ).toBe(false);
  });
});
