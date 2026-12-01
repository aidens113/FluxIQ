// Stop, Take over and Hand back for the panel chat, through the FluxNode run port (the SDK client): a run the
// chat follows is a FluxNode run, and its stop and control are the port's `stop` and `control`. The panel keeps
// no routing of its own over Core's build and session endpoints.
//
//   stop        `fluxNodes.stop(runId)`
//   take over   `fluxNodes.control(runId, "take_over")`
//   hand back   `fluxNodes.control(runId, "hand_back")`
//
// Each press that changes a run tells the rest of the panel (`runtime-run.changed`), so a run list or a run view
// open beside the chat reads at once. A press that names no run (a build by its Flow, or "everything running") has
// nothing to send to a FluxNode run, and is refused in words.
//
// `openInstructions` is absent: the panel shows a run's task instructions in its own Studio, not in this chat.

import type { ChatResult, ChatRunPort, FluxNodeRunPort } from "@fluxiq/ui-components";
import { commitRuntimeRunChanged } from "../../automation-studio/runtime";
import type { ProgramChatTransportOptions } from "./options";
import { projectFor } from "./project-for";

const NO_RUN = "Stop needs the run it is stopping.";

export function createRunPort(fluxNodes: FluxNodeRunPort, options: Pick<ProgramChatTransportOptions, "projectId">): ChatRunPort {
  const told = (named: string | undefined, runId: string) => {
    const project = projectFor(named, options);
    if (project.ok) commitRuntimeRunChanged({ projectId: project.projectId, runId });
  };
  return {
    async stop(target): Promise<ChatResult<{ cancellationRequested?: boolean }>> {
      if (!target.runId) return { ok: false, code: "invalid_request", sentence: NO_RUN };
      const stopped = await fluxNodes.stop(target.runId);
      if (!stopped.ok) return stopped;
      told(target.projectId, target.runId);
      return { ok: true, value: { cancellationRequested: true } };
    },

    async takeOver(target): Promise<ChatResult<unknown>> {
      const taken = await fluxNodes.control(target.runId, "take_over");
      if (taken.ok) told(target.projectId, target.runId);
      return taken;
    },

    async handBack(target): Promise<ChatResult<unknown>> {
      const handed = await fluxNodes.control(target.runId, "hand_back");
      if (handed.ok) told(target.projectId, target.runId);
      return handed;
    }
  };
}
