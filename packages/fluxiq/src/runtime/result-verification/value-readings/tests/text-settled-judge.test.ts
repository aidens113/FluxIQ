// A yes over an exact answer is confirmed when the rows a text test alone left
// out are ones Core settled (t624). A replay of A8 bigbox
// `run-mv96rz6d-745e2940` step 0051's shape on another kind of site: the
// trial stored exactly the rows asked for, a text test of a column the answer
// does not store left out three rows, each witnessed with the value it failed
// on, and every yes quoted the request once beside each condition without
// naming those rows one by one. Each yes was held, and the exact Flow never
// passed. Both a candidate trial and a subflow trial ask this judge
// (`../../build-test/judge.ts`). No model is called; the provider is scripted.
import { describe, expect, it } from "vitest";
import { AUDIOBOOKS_LOW_RATED, AUDIOBOOKS_NOT_ON_SHELF, AUDIOBOOKS_PROMOTED, AUDIOBOOKS_SAMPLER, audiobooksRunSummary } from "./audiobooks-fixture.ts";

describe("the read's account settles a text test's rows by their witnesses", () => {
  it("settles each row the shelf test left out, and the negated title test's row, beside the bound's and the presence test's", () => {
    const conditions = audiobooksRunSummary().reads![0]!.conditions!;
    expect(conditions.map((entry) => entry.leftOutSettled)).toEqual([
      AUDIOBOOKS_PROMOTED,
      AUDIOBOOKS_NOT_ON_SHELF.map(([title]) => title),
      [`${AUDIOBOOKS_LOW_RATED} — rating: 3.7`],
      [AUDIOBOOKS_SAMPLER]
    ]);
    expect(conditions[1]!.settled).toContain("each fails it, so Core settled these rows");
  });

  it("settles none of the text tests' rows when the read sent no witness", () => {
    const conditions = audiobooksRunSummary(false).reads![0]!.conditions!;
    expect(conditions[1]!.leftOutSettled).toBeUndefined();
    expect(conditions[3]!.leftOutSettled).toBeUndefined();
  });
});
