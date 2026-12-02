# Resolved control intent

An interruption is answered through its way out, never its offer. Core holds
that rule without knowing what any environment's controls look like: the
environment reads its own controls and tells Core two things in its own
statements. This page describes both, as the code stands (t1125).

## A press that took an offer: `tookOffer`

A host's draft statement for a call it ran (the `draft` on its tool execution
result) may say `tookOffer: true`: the press accepted what was offered, such as
a subscription, rather than declining or closing it. The host decides it from
its own retained reading of the control it pressed, never from anything the
call carried. The web domain sets it from `webPressTookOffer`
(`domain/src/runtime/llm-evidence/node-run/press-effect/took-offer.ts`
downstream): a press that declared nothing lasting and pressed a control its
capture classifies as accepting, without `responseOnly`.

Core reads it on the parse path (`runtime/llm/evidence-loop-decision.ts`):
only `true` is carried, anything else is read as saying nothing and never
refuses the call. A press that took an offer answered no interruption, so
`interruption` is dropped beside it, on the parse path and again in the call
record (`runtime/llm/evidence-loop/call-record.ts`). The drafted step carries
it (`runtime/flow-authoring/draft/step.ts`, `tookOffer`), and so does a saved
Flow's copy of its steps.

What it changes: the test from the start never makes such a step optional
(`runtime/flow-authoring/draft/sometimes-present.ts`). A site that remembers
the offer taken does not show it again, so the replay may find the press
missing; a Flow that skipped it then would take the offer on some runs and not
on others. The step stays one the Flow always runs, the replay refuses the
Flow as for any other step that did not replay, and the refusal's `offers`
line says in plain words why the step was not made optional and what to do
(`runtime/llm/node-tools/dry-run-gate.ts`). An ordinary missing step in the same
replay is still made optional under the usual rules. The same predicate also
governs a rerun's put-back (`runtime/llm/node-tools/step-place.ts`).

`tookOffer` is neither permission nor an effect class, consequence
declaration or repeat-safety decision. An explicitly lasting declaration still
reaches the permission gate before any press.

## The plan-resolution companion: `controlIntent`

A host's `resolvePlanNodeParameters` may return an optional `controlIntent`
companion on its `status: "resolved"` answer, describing the one control Core
asked the host to resolve:

```ts
type AutomationStudioResolvedControlIntent =
  | Readonly<{ intent: "accept"; responseOnly?: true }>
  | Readonly<{ intent: "dismiss" | "neutral" | "navigate" }>;
```

`accept` remains acceptance. `responseOnly: true` says the control only answers
the interruption containing it, rather than taking an underlying offer. Hosts
derive that from their actual retained evidence, never from model-authored
parameters, facts or metadata.

Core still holds a host to this contract
(`runtime/llm/resolved-control-intent/read.ts`, read from
`runtime/llm/harness-options/plan/parameter-resolution.ts`). It accepts only
ordinary or null-prototype own-data records with the exact discriminants above:
no unknown or symbol key, inherited field or accessor. Only accept can carry
`responseOnly`, and only as literal `true`. An explicitly supplied `undefined`
companion or field is malformed; omission alone is absent. A malformed
companion refuses the node `bootstrap.parameter_resolution_invalid`. Reading it
runs no getters. The companion is accepted only on a `resolved` answer.

Core keeps nothing of an accepted companion. It is not written to node
parameters, graph metadata, fingerprints or saved Flows, and neither plan
resolution nor a completion (`runtime/llm/harness-options/bootstrap-completion.ts`)
returns it: executable plans and their digests are identical whether or not
the host annotated them. Until t1125 both returned a tuple-keyed sidecar for
the candidate submission controller's way-out check
(`flow_script.way_out_accepts`); that controller and its check were removed
with the candidate submission path (t1114), and the sidecar had no reader, so
it was removed. The rule that check held is now held on the press itself
through `tookOffer`, above. The harness-options barrel still exports the public
companion type.
