import { describe, expect, it } from "vitest";
import { checkoutReturnUrls } from "../return-urls";
import { safeReturnTo } from "../safe-return-to";

describe("safeReturnTo", () => {
  it("keeps a same-origin path with its query and fragment", () => {
    expect(safeReturnTo("/cloud/run?project=p1&flow=f1")).toBe("/cloud/run?project=p1&flow=f1");
    expect(safeReturnTo("/cloud/run#top")).toBe("/cloud/run#top");
  });

  it.each([["//evil.example"], ["//evil.example/path"], ["https://evil.example"], ["javascript:alert(1)"], ["/\\evil.example"], ["/a\\b"], ["evil"], [""], ["/ok\nSet-Cookie: x"], ["/\t/evil.example"]])("sends %j to the plan page", (value) => {
    expect(safeReturnTo(value)).toBe("/plans");
  });

  it("sends a value that is not text to the plan page", () => {
    for (const value of [undefined, null, 5, {}, ["/x"]]) expect(safeReturnTo(value)).toBe("/plans");
  });
});

describe("checkoutReturnUrls", () => {
  it("returns to the named page carrying the outcome, replacing one already there", () => {
    expect(checkoutReturnUrls("https://app.example.test", "/cloud/run?flow=f1&checkout=cancel")).toEqual({
      successUrl: "https://app.example.test/cloud/run?flow=f1&checkout=success",
      cancelUrl: "https://app.example.test/cloud/run?flow=f1&checkout=cancel"
    });
  });

  it("falls back to /plans for an unsafe place, never leaving the origin", () => {
    expect(checkoutReturnUrls("https://app.example.test/", "//evil.example")).toEqual({
      successUrl: "https://app.example.test/plans?checkout=success",
      cancelUrl: "https://app.example.test/plans?checkout=cancel"
    });
  });
});
