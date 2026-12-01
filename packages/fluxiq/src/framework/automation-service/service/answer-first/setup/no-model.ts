// An attempt Core has no model for (t1114 phase C): a saved Flow that still does the job replays with no model call,
// so having no model must not stop it. Only what needs a model waits for the person to set one up.
//
// **Which attempts go on without one.** One whose result can be taken with no model call: a caller's own check
// (with the judge not `always`), or checking turned off. Anything else may ask the judge, a model call, so it
// becomes the setup step before anything runs, as it did before (`./setup-needed.ts`). A chat attempt brings no
// caller options and has the judge alone, so it never goes on without a model.
//
// **What it goes on with.** A model that is not there: every call the attempt would make is refused before it is
// sent, under the same code the setup step answers for (`flow_bootstrap.provider_resolution_invalid`, "No model is
// available"). So a saved Flow's replay that needs no call runs to its result, and the first call anything makes
// (an exploration round, a repair) is the setup step: before anything ran, the attempt is untried and keeps nothing
// (`../attempt/rounds.ts`); after the saved Flow acted, what it did is kept and the run waits for the person.

import { flowBootstrapPhaseFailure } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioLlmProviderResolution } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioAnswerFirstCallerOptions } from "../../flow-bootstrap-commands/index.ts";

/** Whether an attempt with these caller options can end with no model call (header). */
export function automationStudioAnswerFirstEndsWithoutModel(caller: Pick<AutomationStudioAnswerFirstCallerOptions, "judge" | "check"> | undefined): boolean {
  if (!caller) return false;
  const judge = caller.judge ?? "auto";
  return judge === "off" || (caller.check !== undefined && judge !== "always");
}

/** The refusal every model call of an attempt with no model meets: the setup step's own code, before anything is sent. */
export function automationStudioAnswerFirstNoModelRefusal(): Error {
  return flowBootstrapPhaseFailure("provider_resolution", undefined, "flow_bootstrap.provider_resolution_invalid");
}

/** A resolution with no model behind it: its provider refuses every call before it is sent (header). */
export function automationStudioAnswerFirstNoModelResolution(): AutomationStudioLlmProviderResolution {
  return {
    provider: {
      metadata: { provider: "none", model: "none" },
      runTask: async () => { throw automationStudioAnswerFirstNoModelRefusal(); }
    }
  };
}
