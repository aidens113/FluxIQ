// Cross-page 1-row multi-column record series accumulation across distinct item places and addresses.
import { describe, expect, it } from "vitest";
import {
  automationStudioAnswerFirstResultPlaceLabels,
  automationStudioAnswerFirstResultPort,
  type AutomationStudioAnswerFirstResultVersion
} from "../index.ts";

const REQUEST = "List each package as a table with columns name, version, license and repository URL.";
const RECORD_LIST = "record:license,name,repositoryUrl,version";

function recordVersion(listKey = RECORD_LIST, fields: Record<string, string> = {}): AutomationStudioAnswerFirstResultVersion {
  return { conditions: [], fields, listKey };
}

describe("cross-page 1-row multi-column record series", () => {
  it("accumulates distinct 1-row record steps across different addresses and replaces only an exact matching listKey + place when versions differ", () => {
    const port = automationStudioAnswerFirstResultPort(REQUEST);
    port.record([
      {
        kind: "page",
        step: { id: "s3", position: 3, writes: { datasetId: "d3", append: false } },
        read: {
          source: "c3",
          version: recordVersion(RECORD_LIST, { name: ".name-a", license: ".lic-a", repositoryUrl: ".repo-a", version: ".ver-a" }),
          place: "/items/alpha",
          where: "app://catalogue/items/alpha",
          kept: [{ license: "MIT", name: "alpha", repositoryUrl: "repo://alpha", version: "1.0.0" }]
        }
      },
      {
        kind: "page",
        step: { id: "s6", position: 6, writes: { datasetId: "d6", append: false } },
        read: {
          source: "c6",
          version: recordVersion(RECORD_LIST, { name: ".name-b", license: ".lic-b", repositoryUrl: ".repo-b", version: ".ver-b" }),
          place: "/items/beta",
          where: "app://catalogue/items/beta",
          kept: [{ license: "Apache-2.0", name: "beta", repositoryUrl: "repo://beta", version: "2.1.0" }]
        }
      },
      {
        kind: "page",
        step: { id: "s9", position: 9, writes: { datasetId: "d9", append: false } },
        read: {
          source: "c9",
          version: recordVersion(RECORD_LIST, { name: ".name-c", license: ".lic-c", repositoryUrl: ".repo-c", version: ".ver-c" }),
          place: "/items/gamma",
          where: "app://catalogue/items/gamma",
          kept: [{ license: "ISC", name: "gamma", repositoryUrl: "repo://gamma", version: "0.4.2" }]
        }
      }
    ]);

    expect(port.outputGroup().map((step) => step.id)).toEqual(["s3", "s6", "s9"]);
    expect(port.answer().rows.map((row) => row.name)).toEqual(["alpha", "beta", "gamma"]);

    // Re-reading /items/beta replaces only /items/beta (even with omitted `where`), keeping /items/alpha and /items/gamma.
    port.record([
      {
        kind: "page",
        step: { id: "s12", position: 12, writes: { datasetId: "d12", append: false } },
        read: {
          source: "c12",
          version: recordVersion(RECORD_LIST, { name: ".name-b2", license: ".lic-b2", repositoryUrl: ".repo-b2", version: ".ver-b2" }),
          place: "/items/beta",
          kept: [{ license: "MIT", name: "beta", repositoryUrl: "repo://beta", version: "2.2.0" }]
        }
      }
    ]);

    expect(port.outputGroup().map((step) => step.id)).toEqual(["s3", "s9", "s12"]);
    expect(port.answer().rows).toEqual([
      { name: "alpha", version: "1.0.0", license: "MIT", "repository URL": "repo://alpha" },
      { name: "gamma", version: "0.4.2", license: "ISC", "repository URL": "repo://gamma" },
      { name: "beta", version: "2.2.0", license: "MIT", "repository URL": "repo://beta" }
    ]);
  });

  it("accumulates into one folded step when 1-row reads share version and omits duplicate places", () => {
    const port = automationStudioAnswerFirstResultPort(REQUEST);
    port.record([
      {
        kind: "page",
        step: { id: "s2", position: 2 },
        read: { source: "c1", version: recordVersion(), place: "location=/items/one", where: "app://host/items/one", kept: [{ license: "MIT", name: "one", repositoryUrl: "repo://one", version: "1.0" }] }
      },
      {
        kind: "page",
        step: { id: "s5", position: 5 },
        read: { source: "c2", version: recordVersion(), place: "location=/items/two", where: "app://host/items/two", kept: [{ license: "BSD-3", name: "two", repositoryUrl: "repo://two", version: "2.0" }] }
      },
      {
        kind: "page",
        step: { id: "s8", position: 8 },
        read: { source: "c3", version: recordVersion(), place: "location=/items/one", where: "app://host/items/one", kept: [{ license: "MIT", name: "one", repositoryUrl: "repo://one", version: "1.1" }] }
      }
    ]);

    expect(port.ledger().steps).toHaveLength(1);
    expect(automationStudioAnswerFirstResultPlaceLabels(port.outputStep()?.pages ?? [])).toEqual(["location=/items/one", "location=/items/two"]);
    expect(port.answer().rows).toEqual([
      { name: "one", version: "1.1", license: "MIT", "repository URL": "repo://one" },
      { name: "two", version: "2.0", license: "BSD-3", "repository URL": "repo://two" }
    ]);
  });

  it("still supersedes a normal slice-paged table when a 1-row page=1 read runs at a new state", () => {
    const port = automationStudioAnswerFirstResultPort("List products with columns title and price.");
    port.record([
      {
        kind: "page",
        step: { id: "s1", position: 1 },
        read: {
          source: "c1",
          version: { conditions: [], fields: { title: ".t", price: ".p" }, listKey: "list:catalogue" },
          place: "page=1",
          where: "app://shop/list?sort=relevance",
          kept: [{ title: "Desk", price: 99 }]
        }
      },
      {
        kind: "page",
        step: { id: "s3", position: 3 },
        read: {
          source: "c2",
          version: { conditions: [{ field: "price", op: "lt", value: 50 }], fields: { title: ".t", price: ".p" }, listKey: "list:catalogue" },
          place: "page=1",
          where: "app://shop/list?sort=price-asc",
          kept: [{ title: "Lamp", price: 29 }]
        }
      }
    ]);

    expect(port.outputGroup().map((step) => step.id)).toEqual(["s3"]);
    expect(port.answer().rows).toEqual([{ title: "Lamp", price: 29 }]);
  });
});
