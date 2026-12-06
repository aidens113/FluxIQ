// The judge of an attempt with no Flow is told nothing of a Flow's shape or steps, and every other
// verification is told exactly what it always was (t861). The digests are of the text as it stood
// before the branch: an edit to a judge's words is a decision, and this makes it a visible one.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { runWithAutomationStudioRunOverrides } from "../../run-overrides/index.ts";
import { automationStudioDiagnosisPromptInstruction } from "../diagnosis-instructions.ts";

const digest = (text: string): string => createHash("sha256").update(text).digest("hex");

describe("the Flow-less branch of a verification's instruction", () => {
  it("says nothing of a Flow, its steps or a test, and keeps the fields and the order", () => {
    const said = automationStudioDiagnosisPromptInstruction("loop_verification", { flowLess: true });
    expect(said).not.toMatch(/flowShape|buildTest|\bFlow\b|\bsteps?\b|\btrial\b/u);
    expect(said).toContain("answersRequest");
    expect(said).toContain("Your verdict is read from the diagnosis");
    expect(said).toContain("answerText the model's own words");
  });

  it("wins over a build test's words, which no attempt has", () => {
    expect(automationStudioDiagnosisPromptInstruction("loop_verification", { flowLess: true, buildTest: true })).toBe(automationStudioDiagnosisPromptInstruction("loop_verification", { flowLess: true }));
  });

  it("leaves every other call's text byte for byte, but for the trail's calibration every judge now ends with (t963)", () => {
    const flowLess = automationStudioDiagnosisPromptInstruction("loop_verification", { flowLess: true });
    const calibration = ` ${flowLess.slice(flowLess.indexOf("resultSummary.trail, where present"))}`;
    const run = automationStudioDiagnosisPromptInstruction("loop_verification");
    const test = automationStudioDiagnosisPromptInstruction("loop_verification", { buildTest: true });
    expect(run.endsWith(calibration)).toBe(true);
    expect(test.endsWith(calibration)).toBe(true);
    expect(digest(run.slice(0, -calibration.length))).toBe("61b227ee5c5e8c866aadb2f47cb2a0043032c34c7ebb55df03d61814badbd58f");
    expect(digest(test.slice(0, -calibration.length))).toBe("719a3743eb6d9943ecc679940220878d4aced865941a44fb85ac9713694e933a");
    expect(digest(automationStudioDiagnosisPromptInstruction("runtime_diagnosis"))).toBe("e7b43626fd5b1a784513f5dfd9bf3e4884160a553736ca8f1b9536b5dc63e39b");
    expect(automationStudioDiagnosisPromptInstruction("runtime_diagnosis", { flowLess: true })).toBe(automationStudioDiagnosisPromptInstruction("runtime_diagnosis"));
  });
});

// t875: a yes over rows stands on them, and a number beside a page number is not a page count by itself.
describe("what the Flow-less judge is told of a yes on rows (t875)", () => {
  const said = automationStudioDiagnosisPromptInstruction("loop_verification", { flowLess: true });

  it("asks a yes over rows to cite them and say how many records the environment shows that answer the request, and how an empty answer is said", () => {
    expect(said).toContain("A yes over rows stands on the rows themselves: cite in diagnosis.checked each stored row that answers the request");
    expect(said).toContain("diagnosis.answerRecords whether the request asks for records as its answer (asked)");
    expect(said).toContain("how many records the environment shows that answer it (siteShows)");
    expect(said).toContain("a yes with asked true and siteShows 0 over no rows");
  });

  it("never reads a number beside a view number as a count of views by itself", () => {
    expect(said).toContain("A number shown beside a part number may count results rather than parts");
    expect(said).toContain("never from such a number alone");
  });

  // The words the realistic scenarios use (`../../result-verification/flow-less/tests/judge.test.ts`), held to the new sentences.
  it("names no realistic scenario's environment or task", () => {
    const added = said.slice(said.indexOf("A yes over rows stands"));
    expect(added.length).toBeGreaterThan(100);
    const WORDS = /\bstores?\b|shop|marketplace|retail|classified|auction|photo|social|network|feed|company|website|professional|product|seller|listing|follow|profile|resume|vacanc|apply|friend|basket|cart\b|towel|watchlist|bid\b|coupon|connection|invitation|saved item|giveaway|quote|job|role|digest|rating|colour|size\b|quantity/iu;
    expect(added.match(WORDS)?.[0]).toBeUndefined();
  });
});

// t963 J2: every judge's own system instruction says how to read the trail and how strict to be, not only the trail's
// note: a finished run's, a build test's and an attempt's with no Flow, after the part a run may override, and in words
// that name no realistic scenario, site, task or answer.
const KINDS = [["a finished run", {}], ["a build test", { buildTest: true }], ["an attempt with no Flow", { flowLess: true }]] as const;
const SENTENCES = [
  "resultSummary.trail, where present, is Core's own record of all that was done on the target to get this result",
  "never require a row to carry a field the request did not ask for as a column",
  "An order is met where the rows keep the order of a list the trail shows the target had sorted that way",
  "until the target answered that there is no further part",
  "Where the request scopes to only the initial or front view or a bounded leading count already satisfied from the start, reading further parts past that scope is not required.",
  "Differing verbatim unit or rate formats printed by the source across items (such as per single unit versus per package or count) are valid verbatim source values, not defects, unless the request explicitly asks to convert or normalize to one unit.",
  "Answer no only on a concrete contradiction"
];

describe("the judges' calibration", () => {
  it.each(KINDS)("is in the system instruction of %s", (_name, judged) => {
    const prompt = automationStudioDiagnosisPromptInstruction("loop_verification", judged);
    for (const sentence of SENTENCES) expect(prompt).toContain(sentence);
  });

  it.each(KINDS)("stays when a run replaces the verification wording, for %s", (_name, judged) => {
    const prompt = runWithAutomationStudioRunOverrides({ prompts: { "judge.verification": { mode: "replace", text: "Judge only the rows." } } }, () => automationStudioDiagnosisPromptInstruction("loop_verification", judged));
    expect(prompt).toContain("Judge only the rows.");
    expect(prompt).toContain(SENTENCES[0]);
  });

  it("is not given to a task that is no judge", () => {
    expect(automationStudioDiagnosisPromptInstruction("runtime_diagnosis")).not.toContain(SENTENCES[0]);
  });

  it("names no realistic scenario, environment, task or this run's answer", () => {
    const SCENARIOS = ["everything-store", "crossborder-marketplace", "bigbox-retail", "job-board", "local-classifieds", "auction-marketplace", "photo-social", "social-network-feed", "company-website", "professional-network"];
    const SITE_WORDS = /store|shop|marketplace|retail|bigbox|crossborder|classified|auction|photo|social|network|feed|company|website|professional|product|seller|listing|follow|like\b|post\b|profile|resume|vacanc|apply/iu;
    const RUN_WORDS = /rolefinch|easily|remote|\buk\b|salary|posting|newest|engineer|careers|\bjobs?\b/iu;
    const sentence = automationStudioDiagnosisPromptInstruction("loop_verification", { flowLess: true }).split("resultSummary.trail, where present")[1]!.toLowerCase();
    for (const scenario of SCENARIOS) for (const word of scenario.split("-")) expect(sentence, word).not.toMatch(new RegExp(String.raw`\b${word}\b`, "u"));
    expect(sentence.match(SITE_WORDS)?.[0]).toBeUndefined();
    expect(sentence.match(RUN_WORDS)?.[0]).toBeUndefined();
  });
});
