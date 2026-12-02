// What the chat model is told about a job the person describes for where they
// are: that it is a task to do from there, said only when the capability that
// does it is offered and their client named where they are. Where they are is
// shown as their client named it, in any environment (t1114).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAutomationStudioPanelCapabilities } from "../../../../framework/automation-service/panel-capabilities/index.ts";
import { AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE, AUTOMATION_STUDIO_CONVERSATION_EXPLORE, AUTOMATION_STUDIO_CONVERSATION_IMPROVE, AUTOMATION_STUDIO_CONVERSATION_RUN_FLOW } from "../../commands/index.ts";
import { automationStudioConversationInstructions, type AutomationStudioConversationDecisionContext } from "../index.ts";

const CREATE_HERE = parseAutomationStudioPanelCapabilities([AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.capability]);
const RUN_ONLY = parseAutomationStudioPanelCapabilities([{ id: "run.execute", title: "Run a Flow", summary: "Run the Flow now.", group: "Running", phrases: ["run it"], consequences: [], arguments: [] }]);
const DESCRIBED_JOB = "A job they describe for where they are";

function instructions(overrides: Partial<AutomationStudioConversationDecisionContext>): string {
  return automationStudioConversationInstructions({ projectId: "project.home", capabilities: CREATE_HERE, flows: [], onScreen: { pageUrl: "https://shop.example.test/" }, ...overrides }, { transcriptWithheld: false });
}

// t885, run-mw9xfwvd-ccc692b2: "that no Flow above already does" read, to a smaller model, as "a Flow
// above does it, so run it", and the same words typed again went to run.execute on the task's own Flow.
describe("the chat model's instructions about a described job, a FluxNode task in every mode (t1114)", () => {
  beforeEach(() => { vi.stubEnv("FLUXIQ_AUTHORING_MODE", "project"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  const flows = [{ flowId: "flow.loans", name: "List the books on loan to member 12" }];

  it("say a described job starts through create-here even when a Flow above was made from the same words, and is never a request to run one", () => {
    const text = instructions({ capabilities: parseAutomationStudioPanelCapabilities([AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.capability, AUTOMATION_STUDIO_CONVERSATION_RUN_FLOW.capability]), flows });
    expect(text).toContain(`${DESCRIBED_JOB} -- something to find, check, list, collect, fill in, change, remove or buy there -- is a task to do from there: choose flow.createHere and pass their whole message, in their own words, as its instruction.`);
    // t973: a model with no thinking read "this page" as "open the right page first".
    expect(text).toContain("They need not go anywhere first: it starts where they are and goes wherever the job needs.");
    expect(text).toContain("That holds just the same when a Flow above was made from the same words before: flow.createHere finds that Flow, does the task with what it kept, and returns the result.");
    expect(text).toContain("A job described again is never a request to run a Flow; run one only when they ask for a Flow to be run without describing a job.");
    expect(text).not.toContain("that no Flow above already does");
  });

  it("say nothing of it when no place is named or the capability is not offered", () => {
    expect(instructions({ onScreen: {}, flows })).not.toContain(DESCRIBED_JOB);
    expect(instructions({ capabilities: RUN_ONLY, flows })).not.toContain(DESCRIBED_JOB);
  });
});

describe("where the person is, in the chat model's instructions (t1114)", () => {
  it("is shown as their client named it, a web page as written and another environment's place alike, never as a browser's", () => {
    const web = instructions({ onScreen: { pageUrl: "https://shop.example.test/kettles?q=blue" } });
    expect(web).toContain('Where they are, as their client names it: https://shop.example.test/kettles?q=blue. Something they ask to be made "here" starts there.');
    expect(web).not.toMatch(/In their browser|on the page/u);
    const kiosk = instructions({ onScreen: { pageUrl: "screen://settings/wifi" } });
    expect(kiosk).toContain('Where they are, as their client names it: screen://settings/wifi. Something they ask to be made "here" starts there.');
    expect(kiosk).toContain(DESCRIBED_JOB);
  });
});

describe("unfinished creation versus improving applied steps", () => {
  it("uses existing explore with the saved goal for continuation, and keeps real improvements separate", () => {
    const capabilities = parseAutomationStudioPanelCapabilities([AUTOMATION_STUDIO_CONVERSATION_EXPLORE.capability, AUTOMATION_STUDIO_CONVERSATION_IMPROVE.capability]);
    const text = instructions({ capabilities, flows: [{ flowId: "flow.kettles", name: "Kettles" }] });
    expect(text).toContain("continue or finish an unfinished creation");
    expect(text).toContain("choose flow.explore for that Flow and omit instruction to use its saved goal");
    expect(text).toContain("A genuinely changed goal goes in instruction");
    expect(text).toContain("Changing a Flow with applied steps uses flow.improve");
    expect(text).toContain("A Flow's name alone does not prove it already does the requested job");
    expect(AUTOMATION_STUDIO_CONVERSATION_EXPLORE.capability.phrases).toContain("continue building it");
  });

  it("does not recommend capabilities the client did not offer", () => {
    const text = instructions({ capabilities: RUN_ONLY });
    expect(text).not.toContain("choose flow.explore");
    expect(text).not.toContain("uses flow.improve");
  });
});

describe("the questions waiting in the thread (A10b)", () => {
  const waitingAsks = [{ askId: "ask.renew", kind: "confirm" as const, question: "Shall I renew the borrowed atlas?", options: [], about: null }];

  it("lists them with their ids but says how to answer one only when ask.answer is offered", () => {
    const text = instructions({ capabilities: RUN_ONLY, waitingAsks });
    expect(text).toContain('  - [ask.renew] "Shall I renew the borrowed atlas?" (a yes-or-no question)');
    expect(text).not.toContain("choose ask.answer");
    expect(text).toContain("The ids are for you alone: never write one in a reply or a question");
  });

  it("says nothing of questions when none waits, and says so when they could not be read", () => {
    expect(instructions({})).not.toContain("question FluxIQ asked");
    expect(instructions({ waitingAsks: [], waitingAsksWithheld: true })).toContain("Whether any question FluxIQ asked is still waiting could not be read just now. If their message answers one, leave askId out");
  });
});
