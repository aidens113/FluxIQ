import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_SITE_RESET_WORDS as WORDS } from "../index.ts";

// The words a refused undo is answered with (`../../action-permissions.ts`). Since t775 no word says acts are undone
// before a trial: a trial runs on the site as it stands and is judged by its change. The other site-reset words went
// with the candidate build and its reset ledger (t1114 B16).

const REALISTIC = /\b(store|shop|cart|basket|checkout|address|job|save|saved|heart|photo|like|liked|post|friend|order|product|follow|feed|profile|apply)\b/iu;
/** A sentence saying acts are undone before every trial (t775 retires it). */
const BEFORE_EVERY_TRIAL = /before (every|each|the next|another|an ordinary) trial|put the site back the way this build found it|admits no trial|no trial can run/iu;

describe("the words of a refused undo", () => {
  it("keeps a refused undo subject to the current settlement conditions", () => {
    const words = WORDS.undoRefused();
    expect(words).toContain("nothing was done");
    expect(words).toContain("Do not repeat the refused effect");
    expect(words).toContain("current listed reset and settlement conditions");
    expect(words).toContain("end honestly");
    expect(words).not.toContain("startedWith.cannotUndo");
    expect(words).not.toContain("the next trial runs with it already done");
  });

  it("never says acts are undone before a trial, and names no scenario (t775)", () => {
    expect(WORDS.undoRefused()).not.toMatch(BEFORE_EVERY_TRIAL);
    expect(WORDS.undoRefused()).not.toMatch(REALISTIC);
  });

  it("holds nothing but the refused undo", () => {
    expect(Object.keys(WORDS)).toEqual(["undoRefused"]);
  });
});
