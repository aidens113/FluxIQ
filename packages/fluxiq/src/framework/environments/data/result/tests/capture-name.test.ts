// A capture's name says which read it is of, so two reads never share one.

import { describe, expect, it } from "vitest";
import { environmentCaptureName } from "../index.ts";

describe("a capture's name", () => {
  it("is the text itself where a capture may be kept under it", () => {
    for (const name of ["call.1", "kiosk.read", "list:0a1b", "a-b_c", "x".repeat(200)]) expect(environmentCaptureName(name)).toBe(name);
  });

  it("is one a capture may be kept under, whatever the text, and another for another text", () => {
    const long = "x".repeat(201);
    const texts = ["a b", "a_b", "a/b", "a\\b", "ä", "ö", "", " ", "_", long, `${long}y`, `${"x".repeat(250)}`, "票", "券"];
    const named = texts.map(environmentCaptureName);
    expect(new Set(named).size).toBe(texts.length);
    for (const name of named) expect(name).toMatch(/^[A-Za-z0-9._:-]{1,200}$/u);
    expect(texts.map(environmentCaptureName)).toEqual(named);
  });

  it("is not taken by a text written to read as another's", () => {
    const named = environmentCaptureName("a b");
    expect(environmentCaptureName(named)).not.toBe(named);
  });
});
