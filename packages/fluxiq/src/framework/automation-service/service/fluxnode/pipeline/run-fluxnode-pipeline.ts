// One data pipeline run (fluxnode-plan D3): the pipeline's compiled Flow, run through the pipeline module's
// own executors (`runCompiledPipelineFlow`), with the ports a run needs bound here: a map step's FluxNode
// call runs that registered FluxNode as a full run of its own (`./fluxnode-flow-caller.ts`), the program's
// callbacks go over `transform_needed` (`./pipeline-sdk-port.ts`), and sinks store with the run (`./datasets.ts`).
//
// **The ending.** The pipeline completing is `achieved`. A mapped call that ends budget_out, stopped or
// waiting ends the pipeline the same way (there is no failed ending), with the cost so far; the records of
// the steps before it are not kept. The program's Stop (or `timeoutMs`) aborts the pipeline and stops the
// call under way. A step that cannot run as declared (a callback that raised, a type the records do not
// fit, a port that was never given) ends the run `stopped` after a failed step event naming why. Core closing under it is no
// Stop (`../fluxnode-run.ts` `interrupt`): it waits for a person with its handle, as a run Core restarted under does.
//
// **What the sinks stored is kept as the run's work ends**, whatever its ending: withheld by every value the run met,
// and only then written where it stays (`./datasets.ts`). A dataset that could not be kept then fails the run, with why.

import { FLUXNODE_MIN_RETRIES, type FluxNodeVerdict } from "@fluxiq/contracts/fluxnode";
import { runWithAutomationStudioRunSettings } from "../../../../../runtime/run-settings/index.ts";
import { SettingsCallerFrame, resolveSettingsForRun } from "../../../../settings/index.ts";
import { PipelineError, PipelineRejectedError, compilePipeline, runCompiledPipelineFlow, type PipelineRunContext, type PipelineRunOutcome } from "../../pipelines/index.ts";
import type { FluxNodeRun } from "../fluxnode-run.ts";
import { fluxNodeCallerSettingsLayers, fluxNodeResolvedSettingsView, fluxNodeRunSettingsProvenance } from "../overrides-frame.ts";
import type { FluxNodeRunOutcome } from "../run-fluxnode.ts";
import { fluxNodePipelineSourceOf, fluxNodeExecutionTargets } from "../act-scope/index.ts";
import { fluxNodeFlowCaller } from "./fluxnode-flow-caller.ts";
import type { FluxNodePipelineContext } from "./fluxnode-pipeline-context.ts";
import { PipelineCallEnded } from "./call-ended.ts";
import { fluxNodePipelineResult, type PipelineResultInput } from "./result.ts";
import { pipelineSdkPort } from "./sdk-port.ts";
import { FLUXNODE_INTERRUPTED } from "../run-store/index.ts";
import { PipelineSecrets } from "./pipeline-secrets.ts";
import { PipelineSpend } from "./spend.ts";
import { fluxNodePipelineStateWithoutSecrets } from "./secret-safe-state.ts";
import type { FluxNodeRegisteredPipeline } from "./registered-pipeline.ts";

const NO_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;
/** The most a failure's words may hold: the contract's `personText`, the same bound a result's own cause is held to. */
const MOST_WORDS = 4000;

export async function runFluxNodePipeline(context: FluxNodePipelineContext, run: FluxNodeRun, registered: FluxNodeRegisteredPipeline, resumeHandle: string): Promise<FluxNodeRunOutcome> {
  const { pipeline } = registered;
  const callerLayers = fluxNodeCallerSettingsLayers({ run: run.carried });
  const resolvedSettings = await SettingsCallerFrame.within(callerLayers, async () => await resolveSettingsForRun(context.service, {
    projectId: registered.projectId,
    flowId: registered.flowId,
    ...(run.owner.principal === "person" ? { personId: run.owner.actorUserId } : {})
  }));
  const { options, rawRetries } = fluxNodeResolvedSettingsView(resolvedSettings);
  run.budgetUsd = options.budgetUsd;
  run.settings = fluxNodeRunSettingsProvenance(
    resolvedSettings,
    rawRetries < FLUXNODE_MIN_RETRIES ? { retries: { value: options.retries, why: `Retries are at least ${FLUXNODE_MIN_RETRIES}.` } } : {}
  );
  const spend = new PipelineSpend();
  const targets = await fluxNodeExecutionTargets(registered, context.flows, run.carried.targets);
  if ("problem" in targets) throw targets.problem;
  // The secret values record fields give mapped calls, withheld from here on everywhere the pipeline keeps or shows them (`./pipeline-secrets.ts`).
  const secrets = new PipelineSecrets((texts) => run.withhold(texts));
  const source = await fluxNodePipelineSourceOf({ ...context, flows: targets.flows }, run, registered, secrets);
  const abort = new AbortController();
  run.whenStopped(() => abort.abort());
  const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => run.stop("The run's time ran out."), options.timeoutMs);
  const ports: PipelineRunContext["ports"] = {
    callFlow: fluxNodeFlowCaller({ flows: targets.flows, runChild: context.runChild, parent: run, spend, secrets }),
    writeDataset: context.datasets.writerFor(run.runId, () => secrets.texts), readDataset: (dataset) => source.readDataset(dataset), sourceSnapshot: (load) => source.read(load),
    state: await fluxNodePipelineStateWithoutSecrets(context.state, pipeline, targets.flows), sdk: pipelineSdkPort(run), now: context.now,
    ...(context.fetch === undefined ? {} : { fetch: context.fetch }), ...(context.writeFile === undefined ? {} : { writeFile: context.writeFile })
  };
  const finished = (fields: Omit<PipelineResultInput, "run" | "registered" | "path" | "cost" | "resumeHandle" | "endedAt">): FluxNodeRunOutcome => {
    const result = fluxNodePipelineResult({ run, registered, path: spend.path, cost: spend.total, resumeHandle, endedAt: context.now(), ...fields });
    return { result: run.settings === undefined ? result : { ...result, settings: structuredClone(run.settings) } };
  };
  const couldNotGoOn = (error: PipelineError): FluxNodeRunOutcome => {
    run.tell({ type: "step", flowId: registered.flowId, stepId: (error.stepId ?? "pipeline").replace(/[^A-Za-z0-9._:-]/gu, "_").slice(0, 128), label: `The pipeline could not go on: ${error.message}`.replace(NO_CONTROL, " ").slice(0, 200), state: "failed" });
    const refuted: FluxNodeVerdict | undefined = error instanceof PipelineRejectedError ? { label: "refuted", by: "type", reason: error.message.replace(NO_CONTROL, " ").slice(0, MOST_WORDS) } : undefined;
    return finished({ status: "failed", failed: { code: "pipeline_failed", cause: `The pipeline could not go on: ${error.message}`.replace(NO_CONTROL, " ").slice(0, MOST_WORDS) }, ...(refuted ? { verdict: refuted } : {}) });
  };
  // A Stop ends it stopped; Core closing under it leaves it to carry on (header).
  const stopped = (): FluxNodeRunOutcome => run.interruptedByClose ? finished({ status: "waiting_for_person", waitingFor: FLUXNODE_INTERRUPTED }) : finished({ status: "stopped" });
  const ran = async (): Promise<FluxNodeRunOutcome> => {
    try {
      if (run.stopRequested) return stopped();
      const outcome: PipelineRunOutcome = await SettingsCallerFrame.within(
        callerLayers,
        async () => await runWithAutomationStudioRunSettings(
          resolvedSettings,
          async () => await secrets.within(() => runCompiledPipelineFlow(compilePipeline(pipeline), { runId: run.runId, flowId: registered.flowId, projectId: registered.projectId, pipeline: registered.name, inputs: run.carried.inputs, ports, signal: abort.signal }))
        )
      );
      const verdict: FluxNodeVerdict = pipeline.outputs === undefined ? { label: "unverified" } : { label: "confirmed", by: "type" };
      return finished({ status: "achieved", records: outcome.records, datasets: outcome.datasets, verdict });
    } catch (error) {
      if (error instanceof PipelineCallEnded) return finished({ status: error.called.status, ...(error.called.waitingFor === undefined ? {} : { waitingFor: error.called.waitingFor }) });
      if (!(error instanceof PipelineError)) throw error;
      if (error.code === "pipeline.aborted" || run.stopRequested) return stopped();
      return couldNotGoOn(error);
    }
  };
  const ended = await ran().then((outcome) => ({ outcome }), (error: unknown) => ({ error }));
  if (timer !== undefined) clearTimeout(timer);
  // What the run met after a sink stored a dataset is withheld from it too, and only then is the dataset written where it stays (header).
  const kept = await context.datasets.ended(run.runId).then(() => undefined, (error: unknown) => ({ error }));
  if ("error" in ended) throw ended.error;
  if (kept === undefined) return ended.outcome;
  if (!(kept.error instanceof PipelineError)) throw kept.error;
  // Said whatever the ending; it takes the place of a result alone, since only a result names the datasets it was kept with.
  const unkept = couldNotGoOn(kept.error);
  return ended.outcome.result.status === "achieved" ? unkept : ended.outcome;
}
