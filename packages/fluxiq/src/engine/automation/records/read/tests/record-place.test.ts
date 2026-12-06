// Tests for path, scheme-URI, and key-value location `place` tokens emitted by cross-page record reads.
import { describe, expect, it } from "vitest";
import { automationStudioRecordReadPlace } from "../index.ts";

describe("automationStudioRecordReadPlace", () => {
  it("accepts traditional pager tokens, rooted paths, scheme URIs, and location key-value pairs", () => {
    for (const valid of [
      "page=2",
      "offset=40&limit=20",
      "cursor=abc_123-XYZ",
      "/items/serde",
      "/catalogue/records/alpha?tab=details&view=full",
      "/",
      "app://catalogue/items/serde",
      "library://loan/alpha?part=1",
      "location=/items/serde",
      "path=/records/tokio",
      "location=app://catalogue/items/serde?tab=summary",
      "item=serde-1.0:mit"
    ]) {
      expect(automationStudioRecordReadPlace({ read: { place: valid } }, ["read", "extracted"]), valid).toBe(valid);
    }
  });

  it("still rejects empty values, prose with spaces, bare tokens, markup/JSON, and overly long query chains", () => {
    for (const invalid of [
      "",
      "   ",
      "page 2",
      "second item",
      "serde",
      "2",
      "Location=/items/serde",
      "<item>",
      '{"place":"/items/serde"}',
      "page=1=2",
      "a=1&b=2&c=3&d=4&e=5"
    ]) {
      expect(automationStudioRecordReadPlace({ read: { place: invalid } }, ["read", "extracted"]), invalid).toBeUndefined();
    }
  });
});
