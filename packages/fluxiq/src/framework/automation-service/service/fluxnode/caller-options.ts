// A FluxNode run's settings as the Answer First attempt takes them (`AutomationStudioAnswerFirstCallerOptions`;
// fluxnode-plan N1-N7). The attempt is the one engine: this only says, per run, what the chat would
// have said by default.
//
// - **The task key** is the name and spec hash, never the inputs: other inputs are the same task, and
//   find its saved Flow. `explore` runs under a key of its own, so it starts fresh and the task's
//   learned Flow is kept as it was, still the one an `auto` run uses. A pinned FluxNode's `auto` run
//   keeps what it changes under a key of its own too (`./caller-key.ts`, `./pin/`). A run keyed by its
//   words (`words`, t1114 I-2) gives the attempt no key, so it names its task by words and origin as
//   the chat does.
// - **The act scope** is the run's own execution (`./act-scope/`): the task key finds the saved Flow, and
//   the scope says whose landed acts are carried, so a run with new inputs, or the same inputs asked
//   again, lands its acts, and only a retry of the same idempotency key or a resume continues a record.
// - **The judge.** The type and the developer's check run before any judge, both through the check
//   bridge. `auto` means the judge only when there is no developer check, so a run with a declared type
//   and no check asks the attempt for `always`: the type is checked, then the judge. With neither a
//   type nor a check there is no bridge and the judge mode is passed as it is.
// - **The scope is the grant:** its act classes as Core's consequences, and its sites. A run that asks
//   its one permission question at start (`context.confirmActs: "at_start"`) passes the same scope, but its
//   request declares the classes to ask about (`./run-context/`), so the attempt holds the scope as a limit
//   (its sites, and which classes may ever be granted) and grants nothing until the person answers the start
//   question through the person sink (`../answer-first/caller/applied.ts`), as the chat's does.
// - **The inputs** go with the attempt, so a saved Flow runs on them (`../answer-first/flow-run/`).
// - **The runtime** the run was admitted to (`./runtime-view/`), on every call, a resume's included.

import type { FluxNodeActClass, FluxNodeResolvedOptions, FluxNodeResolvedOverrides, FluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";
import type { AutomationStudioRuntimeView } from "../../../../runtime/automation-runtimes/index.ts";
import type { AutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import type { AutomationStudioAnswerFirstCallerOptions, AutomationStudioAnswerFirstPersonAskSink } from "../flow-bootstrap-commands/index.ts";
import { FLUXNODE_ACT_CONSEQUENCES } from "./act-consequences.ts";
import { fluxNodeActScope } from "./act-scope/index.ts";
import { fluxNodeCallerKey } from "./caller-key.ts";
import type { FluxNodeCheckBridge } from "./events/index.ts";
import { fluxNodeOutputRequiresRows } from "./outputs/index.ts";

export type FluxNodeCallerOptionsInput = {
  spec: Pick<FluxNodeSpec, "name" | "scope" | "hasCheck" | "outputs">;
  specHash: string;
  runId: string;
  /** The execution the run's lasting acts belong to (`./act-scope/`). Absent, the run's own. */
  actScope?: string | undefined;
  /** A continuation keeps the first attempt's task identity, including its explore/pin variant. */
  taskKey?: string | undefined;
  options: FluxNodeResolvedOptions;
  inputs: JsonObject;
  bridge: FluxNodeCheckBridge | undefined;
  personAsk: AutomationStudioAnswerFirstPersonAskSink;
  /** The run's judge criteria differ from those the Flow was last judged with: the judge runs again (unless it is off). */
  judgeChanged?: boolean | undefined;
  /** The FluxNode is pinned: an `auto` run keeps what it changes apart from the pinned Flow (`./pin/`). */
  pinned?: boolean | undefined;
  /** The overrides frame the run sets around the attempt, kept so a person's press on the attempt goes on under it. Never holds a secret. */
  runOverrides?: AutomationStudioRunOverrides | undefined;
  /** Non-default prediction policy overrides resolved for this run (`predictionPolicy.*`). */
  predictionPolicy?: FluxNodeResolvedOverrides["predictionPolicy"] | undefined;
  /** Non-default repeat policy overrides resolved for this run (`repeatPolicy.*`). */
  repeatPolicy?: FluxNodeResolvedOverrides["repeatPolicy"] | undefined;
  /** The task is known by its words and origin, not the spec (`context.taskIdentity: "words"`): no key is given. */
  words?: boolean | undefined;
  /** The environment the run was admitted to; absent, the service's bound one. */
  runtime?: AutomationStudioRuntimeView | undefined;
};

export function fluxNodeCallerOptions(input: FluxNodeCallerOptionsInput): AutomationStudioAnswerFirstCallerOptions {
  const { spec, specHash, options, bridge } = input;
  const permittedConsequences = fluxNodePermittedConsequences(spec.scope.acts);
  const actScope = input.actScope ?? fluxNodeActScope({ runId: input.runId });
  const predictionPolicy = compactPolicy(input.predictionPolicy);
  const repeatPolicy = compactPolicy(input.repeatPolicy);
  return {
    fluxNodeRunId: input.runId,
    ...(input.words === true ? {} : { taskKey: input.taskKey ?? fluxNodeCallerKey({ name: spec.name, specHash, ...(options.mode === "explore" ? { explore: actScope } : { pinned: input.pinned }) }) }),
    ...(fluxNodeOutputRequiresRows(spec.outputs, input.inputs) ? { requiresDataOutput: true as const } : {}),
    actScope,
    ...(options.model === undefined ? {} : { model: options.model }),
    budgetUsd: options.budgetUsd,
    judge: input.judgeChanged === true && options.judge !== "off" ? "always" : bridge && options.judge === "auto" && !spec.hasCheck ? "always" : options.judge,
    ...(bridge ? { check: bridge.check } : {}),
    ...(options.humanness === undefined ? {} : { humanness: options.humanness }),
    ...(options.prediction !== undefined && options.prediction !== "off" ? { prediction: options.prediction } : {}),
    ...(predictionPolicy === undefined ? {} : { predictionPolicy }),
    ...(repeatPolicy === undefined ? {} : { repeatPolicy }),
    personAsk: input.personAsk,
    scope: { permittedConsequences, ...(spec.scope.sites === undefined ? {} : { sites: [...spec.scope.sites] }) },
    inputs: structuredClone(input.inputs),
    ...(input.runOverrides === undefined ? {} : { runOverrides: structuredClone(input.runOverrides) }),
    ...(input.runtime === undefined ? {} : { runtime: input.runtime })
  };
}

function compactPolicy<T extends Record<string, unknown>>(policy: T | undefined): T | undefined {
  if (!policy) return undefined;
  const kept = Object.fromEntries(
    Object.entries(policy).filter(([, value]) => value !== undefined)
  ) as T;
  return Object.keys(kept).length > 0 ? structuredClone(kept) : undefined;
}

/** The consequences a scope's act classes grant, as the attempt's request is given them too. */
export function fluxNodePermittedConsequences(acts: readonly FluxNodeActClass[]): AutomationStudioActionConsequence[] {
  return [...new Set(acts.flatMap((act) => FLUXNODE_ACT_CONSEQUENCES[act]))];
}
