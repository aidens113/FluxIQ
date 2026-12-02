// An attempt's input with its caller's grant and person port in place (fluxnode-plan N6). Absent
// options leave the input exactly as the chat made it.
//
// **The scope is the standing grant.** Its consequences replace the request's, and the permission
// gate is given no way to ask: an act outside the grant is refused, the domain says so to the model,
// and the rounds look for another way, as they do after a person's no. Nothing asks mid-run.
// Nor is the instruction read for what it asks (`../../instruction-authority.ts`): that read informs
// a question, and with the grant standing there is none to put, so a model is never paid for it. A
// FluxNode's replay of a lasting act therefore makes no call at all (t909). Without a scope the gate
// reads it as the chat's does.
//
// **A scope with a question at start is a limit, not a grant** (t1114 I-2, a FluxNode run's
// `confirmActs: "at_start"`). Where the request declares the classes its one question at start asks
// about (`taskActs`), the scope still holds the sites and the classes that may ever be granted (the
// call chain's `./scope-gate.ts`, a saved Flow's `./replay-scope.ts`), but grants nothing: the
// request's own permitted consequences stand, and the gate asks once at start, as the chat's does,
// through the person sink.
//
// **A person-ask sink replaces the Flow's conversation** for every question an attempt puts to a
// person: a check only a person can clear, a stuck attempt's question and, with no standing grant, a
// permission question (through the creation's port, which opens nothing once the reading was
// refused, as the conversation's does).

import type { AutomationStudioAnswerFirstAttemptInput } from "../attempt/index.ts";
import { automationStudioAnswerFirstPersonSinkPort } from "./person-sink.ts";

export function automationStudioAnswerFirstCallerApplied(input: AutomationStudioAnswerFirstAttemptInput): AutomationStudioAnswerFirstAttemptInput {
  const caller = input.caller;
  if (!caller) return input;
  const port = caller.personAsk ? automationStudioAnswerFirstPersonSinkPort(caller.personAsk) : undefined;
  const { ask, ...ground } = input.permissionGround;
  const { deriveInstructed: _read, ...unread } = ground;
  const signal = input.cancellation.signal();
  const standing = caller.scope !== undefined && !(input.taskActs !== undefined && input.taskActs.length > 0);
  const permissionGround = standing
    ? { ...unread, permittedConsequences: [...caller.scope!.permittedConsequences] }
    : port ? { ...ground, ask: { ...ask, port: input.creation.askPort(port), ...(signal ? { signal } : {}) } } : input.permissionGround;
  return { ...input, permissionGround, ...(port ? { personAsk: { port } } : {}) };
}
