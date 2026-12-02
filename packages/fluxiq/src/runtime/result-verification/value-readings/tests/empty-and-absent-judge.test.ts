// A yes over an exact answer is confirmed when the rows a bound left out with
// no value, and the rows a text test left out whose witness found no value,
// are ones Core settled (t636). A replay of A8 social `run-mv9ml775-9872e63e`
// steps 0208 and 0214's shape on another kind of site
// (`./tool-waitlist-fixture.ts`): both trials stored exactly the rows asked
// for, and 8 yeses out of 8 were held because neither kind of row was settled.
// Both a candidate trial and a subflow trial ask this judge
// (`../../build-test/judge.ts`). No model is called; the provider is scripted.
import { describe, expect, it } from "vitest";
import { WAITLIST_EMPTY, WAITLIST_FEW, waitlistRunSummary } from "./tool-waitlist-fixture.ts";

describe("the reads' accounts settle a bound's empty row and a text test's absent rows", () => {
  it("settles the empty row beside the numbers that fail the bound, and every row the approval text was not found on", () => {
    const [eligible, approved] = waitlistRunSummary().reads!;
    const bound = eligible!.conditions![0]!;
    expect(bound.leftOutSettled).toEqual([...WAITLIST_FEW.slice(0, 2).map(([member, sessions]) => `${member} — sessions: ${sessions}`), `${WAITLIST_EMPTY} — sessions: (no value)`]);
    expect(bound.settled).toContain("where the read found no sessions, a row with no number fails every bound");
    const text = approved!.conditions![0]!;
    expect(text.leftOutSettled).toEqual(WAITLIST_FEW.map(([member]) => member));
    expect(text.settled).toContain("the read found no value to test");
  });
});
