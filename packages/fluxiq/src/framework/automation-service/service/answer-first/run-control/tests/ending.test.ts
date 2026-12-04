// What an attempt's run says as it closes: its work ended, and that it was stopped where a Stop ended it.
import { describe, expect, it } from "vitest";
import { automationStudioActivityHub } from "../../../../../../runtime/activity/index.ts";
import { AutomationStudioRunControlRegistry } from "../../../../run-control/index.ts";
import { automationStudioAnswerFirstOpenRunControl } from "../open.ts";

type Heard = Parameters<Parameters<typeof automationStudioActivityHub.subscribe>[0]>[0];

function lastActivity(stopped: boolean): Heard | undefined {
  const projectId = `project-${stopped ? "stopped" : "ended"}`;
  const cancel = new AbortController();
  const run = { runId: "explore.1", control: undefined, input: { projectId, flowId: "flow-1", runControl: new AutomationStudioRunControlRegistry(), cancellation: { signal: () => cancel.signal } } };
  const heard: Heard[] = [];
  const unsubscribe = automationStudioActivityHub.subscribe((event) => { if (event.subject.projectId === projectId) heard.push(event); });
  const close = automationStudioAnswerFirstOpenRunControl(run as unknown as Parameters<typeof automationStudioAnswerFirstOpenRunControl>[0]);
  if (stopped) cancel.abort();
  close();
  unsubscribe();
  return heard.filter((event) => event.phase === "done").at(-1);
}

describe("an attempt's last activity", () => {
  it("says it was stopped where a Stop ended it", () => {
    expect(lastActivity(true)).toMatchObject({ final: true, stopped: true });
  });

  it("says nothing of a stop where it ended by itself", () => {
    const last = lastActivity(false);
    expect(last).toMatchObject({ final: true });
    expect(last).not.toHaveProperty("stopped");
  });
});
