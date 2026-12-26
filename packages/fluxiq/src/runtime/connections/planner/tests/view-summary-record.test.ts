import { describe, expect, it } from "vitest";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../../working-memory/index.ts";
import { extractViewSummaryRecord, selectWorkingMemoryWithViewSummary } from "../view-summary-record.ts";

interface TestNodeSpec {
  readonly id: string;
  readonly kind?: string;
  readonly role?: string;
  readonly text?: string;
  readonly label?: string;
  readonly title?: string;
  readonly level?: number;
  readonly actions?: readonly string[];
  readonly children?: readonly TestNodeSpec[];
}

function makeWorkingMemory(
  specs: readonly TestNodeSpec[],
  context: Readonly<Record<string, string>> = {}
): WorkingMemoryState {
  const nodes = new Map<string, WorkingMemoryNodeSnapshot>();
  const rootNodeIds: string[] = [];

  const addNode = (spec: TestNodeSpec, parentId: string | undefined): void => {
    const attributes: Record<string, string | number> = {};
    if (spec.kind !== undefined) attributes.kind = spec.kind;
    if (spec.role !== undefined) attributes.role = spec.role;
    if (spec.text !== undefined) attributes.text = spec.text;
    if (spec.label !== undefined) attributes.label = spec.label;
    if (spec.title !== undefined) attributes.title = spec.title;
    if (spec.level !== undefined) attributes.level = spec.level;
    const childIds = (spec.children ?? []).map((child) => child.id);
    nodes.set(spec.id, {
      nodeId: spec.id,
      ...(parentId !== undefined ? { parentId } : {}),
      childIds,
      attributes,
      actions: spec.actions ?? [],
      secretAttributeNames: []
    });
    for (const child of spec.children ?? []) {
      addNode(child, spec.id);
    }
  };

  for (const spec of specs) {
    rootNodeIds.push(spec.id);
    addNode(spec, undefined);
  }

  return {
    snapshotId: "snap-1",
    environmentId: "env-test",
    stepIndex: 0,
    observedAtMs: 1_000,
    settled: true,
    context,
    nodes,
    rootNodeIds,
    observations: [],
    observationsByPredicate: new Map(),
    observationsByNodeId: new Map(),
    stateSignature: "sig-1",
    resolveRef: (nodeId) => nodeId
  };
}

describe("extractViewSummaryRecord", () => {
  it("preserves backward-compatible title, heading, summary, description, and context extraction", () => {
    const wm = makeWorkingMemory(
      [
        { id: "n1", kind: "h1", text: "Example Entry" },
        { id: "n2", kind: "text", role: "nav", text: "Skip to main content here please" },
        { id: "n3", kind: "paragraph", text: "Skip to navigation instructions for this view." },
        { id: "n4", kind: "paragraph", text: "A clear opening paragraph describing the subject in full." }
      ],
      { url: "https://example.org/entry", screen: "detail", empty: "   ", title: "Fallback Context Title" }
    );

    const record = extractViewSummaryRecord(wm);
    expect(record).toEqual({
      title: "Example Entry",
      heading: "Example Entry",
      summary: "A clear opening paragraph describing the subject in full.",
      description: "A clear opening paragraph describing the subject in full.",
      url: "https://example.org/entry",
      screen: "detail"
    });
  });

  it("returns undefined for empty or boilerplate-only views", () => {
    const wm = makeWorkingMemory(
      [
        { id: "n1", kind: "nav", role: "navigation", children: [{ id: "n2", kind: "link", role: "link", text: "Home", actions: ["activate"] }] },
        { id: "n3", kind: "text", text: "No results found" }
      ],
      { url: "https://example.org/empty" }
    );
    expect(extractViewSummaryRecord(wm)).toBeUndefined();
  });

  it("extracts Homebrew-like inline Version, License, description, title, and url without false date", () => {
    const wm = makeWorkingMemory(
      [
        { id: "n1", kind: "h1", text: "ca-certificates" },
        { id: "n2", kind: "li", text: "Version: 2026-12-01" },
        { id: "n3", kind: "li", text: "License: MPL-2.0" },
        { id: "n4", kind: "paragraph", text: "Mozilla CA certificate store bundle distributed for TLS validation." }
      ],
      { url: "https://formulae.example.org/formula/ca-certificates" }
    );

    const record = extractViewSummaryRecord(wm);
    expect(record).toMatchObject({
      title: "ca-certificates",
      heading: "ca-certificates",
      version: "2026-12-01",
      license: "MPL-2.0",
      description: "Mozilla CA certificate store bundle distributed for TLS validation.",
      summary: "Mozilla CA certificate store bundle distributed for TLS validation.",
      url: "https://formulae.example.org/formula/ca-certificates"
    });
    expect(record?.date).toBeUndefined();
  });

  it("extracts Wiktionary-like partOfSpeech and primaryDefinition from secondary heading and list item", () => {
    const wm = makeWorkingMemory(
      [
        { id: "n1", kind: "h1", text: "avatar" },
        { id: "n2", kind: "h3", text: "Noun" },
        { id: "n3", kind: "li", text: "The incarnation of a deity in human or animal form." }
      ],
      { url: "https://dict.example.org/wiki/avatar" }
    );

    expect(extractViewSummaryRecord(wm)).toMatchObject({
      title: "avatar",
      partOfSpeech: "Noun",
      primaryDefinition: "The incarnation of a deity in human or animal form.",
      definition: "The incarnation of a deity in human or animal form.",
      url: "https://dict.example.org/wiki/avatar"
    });
  });

  it("prefers list-item definition over intervening headword line and stops at the next heading", () => {
    const wm = makeWorkingMemory([
      { id: "n1", kind: "h1", text: "avatar" },
      { id: "n2", kind: "h3", text: "Noun" },
      { id: "n3", kind: "paragraph", text: "avatar (plural avatars)" },
      {
        id: "ol",
        kind: "section",
        children: [
          {
            id: "li-1",
            kind: "li",
            children: [
              { id: "s1", kind: "span", text: "The incarnation of a" },
              { id: "s2", kind: "link", role: "link", text: "deity", actions: ["activate"] }
            ]
          }
        ]
      },
      { id: "n4", kind: "h4", text: "Synonyms" },
      { id: "n5", kind: "li", text: "embodiment" }
    ]);

    const record = extractViewSummaryRecord(wm);
    expect(record).toMatchObject({
      title: "avatar",
      partOfSpeech: "Noun",
      primaryDefinition: "The incarnation of a deity",
      synonyms: "embodiment"
    });
  });

  it("extracts NASA-like sibling label-value Status, dt/dd pairs, and trailing-colon labels", () => {
    const wm = makeWorkingMemory(
      [
        { id: "n1", kind: "h1", text: "3D Tissue Chips" },
        {
          id: "meta",
          kind: "div",
          children: [
            { id: "lbl-status", kind: "span", text: "Status" },
            { id: "val-status", kind: "span", text: "Active" },
            { id: "dt-org", kind: "dt", text: "Lead Center" },
            { id: "dd-org", kind: "dd", text: "Ames Research Center" },
            { id: "lbl-ver", kind: "span", text: "Current version:" },
            { id: "val-ver", kind: "span", text: "2.4.1" },
            { id: "lbl-empty-1", kind: "th", text: "Version" },
            { id: "lbl-empty-2", kind: "th", text: "License" }
          ]
        },
        { id: "n4", kind: "paragraph", text: "Investigating human cell behavior in microgravity over multi-week flights." }
      ],
      { url: "https://science.example.org/project/3d-tissue-chips" }
    );

    const record = extractViewSummaryRecord(wm);
    expect(record).toMatchObject({
      title: "3D Tissue Chips",
      status: "Active",
      leadCenter: "Ames Research Center",
      currentVersion: "2.4.1",
      summary: "Investigating human cell behavior in microgravity over multi-week flights.",
      url: "https://science.example.org/project/3d-tissue-chips"
    });
    expect(record?.license).toBeUndefined();
  });

  it("extracts NPR/OpenStax-like byline, author, date, summary, and Authors section heading", () => {
    const nprWm = makeWorkingMemory(
      [
        { id: "n1", kind: "h1", text: "Holiday Travel" },
        { id: "n2", kind: "text", text: "By Jane Doe" },
        { id: "n3", kind: "text", text: "December 25, 2026" },
        { id: "n4", kind: "paragraph", text: "Airports reported steady passenger volume across regional hubs throughout the week." }
      ],
      { url: "https://news.example.org/holiday-travel" }
    );

    expect(extractViewSummaryRecord(nprWm)).toMatchObject({
      title: "Holiday Travel",
      author: "Jane Doe",
      byline: "By Jane Doe",
      date: "December 25, 2026",
      summary: "Airports reported steady passenger volume across regional hubs throughout the week.",
      url: "https://news.example.org/holiday-travel"
    });

    const openStaxWm = makeWorkingMemory(
      [
        { id: "h1", kind: "h1", text: "College Physics" },
        { id: "h2", kind: "h2", text: "Authors" },
        { id: "a1", kind: "text", text: "Jane Doe, John Smith" },
        { id: "p1", kind: "paragraph", text: "An introductory text covering mechanics, waves, and thermodynamics." }
      ],
      { url: "https://books.example.org/college-physics" }
    );

    expect(extractViewSummaryRecord(openStaxWm)).toMatchObject({
      title: "College Physics",
      authors: "Jane Doe, John Smith",
      summary: "An introductory text covering mechanics, waves, and thermodynamics.",
      url: "https://books.example.org/college-physics"
    });

    const writtenByWm = makeWorkingMemory([
      { id: "h1", kind: "h1", text: "Field Notes" },
      { id: "b1", kind: "text", text: "Written by Alice Smith — Staff Writer" },
      { id: "d1", kind: "text", text: "Published: 2026-12-25" }
    ]);
    expect(extractViewSummaryRecord(writtenByWm)).toMatchObject({
      author: "Alice Smith",
      byline: "Written by Alice Smith",
      published: "2026-12-25",
      date: "2026-12-25"
    });
  });

  it("extracts e-commerce price, rating, brand, SKU, summary, title, and url", () => {
    const wm = makeWorkingMemory(
      [
        { id: "n1", kind: "h1", text: "Studio Monitor" },
        { id: "n2", kind: "text", text: "$249.99" },
        { id: "n3", kind: "text", text: "4.8 out of 5" },
        { id: "n4", kind: "li", text: "Brand: Northstar Audio" },
        { id: "n5", kind: "li", text: "SKU: ABC-123" },
        { id: "n6", kind: "paragraph", text: "Balanced near-field acoustic monitor built for compact editing desks." }
      ],
      { url: "https://shop.example.org/items/studio-monitor" }
    );

    expect(extractViewSummaryRecord(wm)).toMatchObject({
      title: "Studio Monitor",
      price: "$249.99",
      rating: "4.8 out of 5",
      brand: "Northstar Audio",
      sku: "ABC-123",
      summary: "Balanced near-field acoustic monitor built for compact editing desks.",
      url: "https://shop.example.org/items/studio-monitor"
    });

    const euroWm = makeWorkingMemory([
      { id: "h1", kind: "h1", text: "Desk Lamp" },
      { id: "p", kind: "text", text: "€120" },
      { id: "r", kind: "text", text: "4.6 stars" }
    ]);
    expect(extractViewSummaryRecord(euroWm)).toMatchObject({
      price: "€120",
      rating: "4.6 stars"
    });

    const gbpWm = makeWorkingMemory([
      { id: "h1", kind: "h1", text: "Kettle" },
      { id: "p", kind: "text", text: "£29.50" },
      { id: "r", kind: "text", text: "4.8 / 5" }
    ]);
    expect(extractViewSummaryRecord(gbpWm)).toMatchObject({
      price: "£29.50",
      rating: "4.8 / 5"
    });
  });

  it("handles delimited inline pairs without splitting prose values and preserves context precedence", () => {
    const wm = makeWorkingMemory(
      [
        { id: "n1", kind: "h1", text: "Tooling Guide" },
        { id: "n2", kind: "text", text: "Version: 3.1.2 · License: MIT" },
        { id: "n3", kind: "text", text: "Published: 2026-12-25 | By Jane Doe" },
        { id: "n4", kind: "text", text: "URL: https://override.example.org/wrong" },
        { id: "n5", kind: "text", text: "Category: Fast | reliable | secure" }
      ],
      { url: "https://canonical.example.org/guide" }
    );

    expect(extractViewSummaryRecord(wm)).toMatchObject({
      title: "Tooling Guide",
      version: "3.1.2",
      license: "MIT",
      published: "2026-12-25",
      date: "2026-12-25",
      author: "Jane Doe",
      byline: "By Jane Doe",
      category: "Fast | reliable | secure",
      url: "https://canonical.example.org/guide"
    });
  });

  it("detects prominent semver near top while ignoring IPv4 and changelog versions below h2", () => {
    const topVersionWm = makeWorkingMemory([
      { id: "n1", kind: "h1", text: "Archive Tool" },
      { id: "n2", kind: "text", text: "Endpoint 127.0.0.1" },
      { id: "n3", kind: "text", text: "v1.2.3" },
      { id: "n4", kind: "h2", text: "Changelog" },
      { id: "n5", kind: "text", text: "0.1.2" }
    ]);
    expect(extractViewSummaryRecord(topVersionWm)?.version).toBe("v1.2.3");

    const calverWm = makeWorkingMemory([
      { id: "n1", kind: "h1", text: "Certificates" },
      { id: "n2", kind: "text", text: "2026.12.1" }
    ]);
    expect(extractViewSummaryRecord(calverWm)?.version).toBe("2026.12.1");

    const belowH2Wm = makeWorkingMemory([
      { id: "n1", kind: "h1", text: "Archive Tool" },
      { id: "n2", kind: "h2", text: "Changelog" },
      { id: "n3", kind: "text", text: "Fixed bug in 0.1.2" }
    ]);
    expect(extractViewSummaryRecord(belowH2Wm)?.version).toBeUndefined();
  });

  it("ignores nav, footer, and UI phrase noise when extracting metadata and bylines", () => {
    const wm = makeWorkingMemory([
      {
        id: "nav",
        kind: "nav",
        role: "navigation",
        children: [
          { id: "nav-kv", kind: "text", text: "License: WRONG" },
          { id: "nav-by", kind: "text", text: "By Site Admin" },
          { id: "nav-price", kind: "text", text: "$999.00" }
        ]
      },
      { id: "h1", kind: "h1", text: "Real Article" },
      { id: "ui1", kind: "span", text: "Sort by Price" },
      { id: "ui2", kind: "span", text: "By clicking continue you agree to the policy." },
      { id: "ui3", kind: "span", text: "By default this option stays enabled." },
      { id: "p1", kind: "paragraph", text: "Real body prose explaining the actual article topic in detail." },
      {
        id: "footer",
        kind: "footer",
        role: "contentinfo",
        children: [
          { id: "ft-kv", kind: "text", text: "Author: Footer Bot" },
          { id: "ft-dt", kind: "dt", text: "Status" },
          { id: "ft-dd", kind: "dd", text: "Deprecated" }
        ]
      }
    ]);

    const record = extractViewSummaryRecord(wm);
    expect(record).toEqual({
      title: "Real Article",
      heading: "Real Article",
      summary: "Real body prose explaining the actual article topic in detail.",
      description: "Real body prose explaining the actual article topic in detail."
    });
  });

  it("lets selectWorkingMemoryWithViewSummary choose the enriched detail record for requested fields", () => {
    const wm = makeWorkingMemory(
      [
        { id: "n1", kind: "h1", text: "ca-certificates" },
        { id: "n2", kind: "li", text: "Version: 2026-12-01" },
        { id: "n3", kind: "li", text: "License: MPL-2.0" },
        { id: "n4", kind: "paragraph", text: "Mozilla CA certificate store bundle distributed for TLS validation." }
      ],
      { url: "https://formulae.example.org/formula/ca-certificates" }
    );

    const rows = selectWorkingMemoryWithViewSummary(
      [{ title: "ca-certificates" }],
      wm,
      ["title", "version", "license", "description"],
      undefined
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: "ca-certificates",
      version: "2026-12-01",
      license: "MPL-2.0",
      description: "Mozilla CA certificate store bundle distributed for TLS validation.",
      url: "https://formulae.example.org/formula/ca-certificates"
    });
  });
});
