import type {
  ClientGatewayTraceOperation,
  ClientGatewayTraceStateCallKind,
  ClientGatewayTraceStateDomain,
  ClientGatewayTraceStateNormalisation,
  ClientGatewayTraceStateRecordedCall,
  ClientGatewayTraceStateSight
} from "../../../../client-gateway/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentNames } from "../../names/index.ts";
import { environmentActAnswerFits } from "./answer-fits.ts";
import { environmentAnswerReading, type EnvironmentAnsweredCall } from "./answer-reading.ts";
import { environmentCanonicalText } from "./canonical.ts";
import { environmentComputedRead } from "./computed-read.ts";
import type { EnvironmentWithTrace } from "./environment.ts";
import { environmentRowPlace } from "./row-place.ts";
import { environmentSameTarget } from "./same-target.ts";
import { environmentSentCall, type EnvironmentSentCall } from "./sent-call.ts";
import { environmentSightReader } from "./sight-reader.ts";
import { EnvironmentSight } from "./sight.ts";
import { environmentTookAwayItsTarget } from "./took-away.ts";

type Sight = ClientGatewayTraceStateSight | null | undefined;

/**
 * An environment's half of the state engine (`client-gateway/trace-state/`), made from what it
 * declares and from the views its recordings hold, so the offline engine can run a Flow on them.
 * What neither can say, the environment may (`EnvironmentTrace`, each member optional).
 *
 * - **What the client showed.** Each recorded call has the view it was sent on and the one it led
 *   to, so a call stands where its view was, and an act that led to another view moves the walk
 *   there, whether its answer carried that view or the client sent it after.
 * - **Kind.** An action that `returns: "data"` reads, unless it does something lasting; a call the
 *   environment says only changes the view moves (`viewMove`), unless it may do something lasting;
 *   every other call acts, since it may change more than the view.
 * - **Same call.** The same action, the same values, and the same targets by identity, each in the
 *   view its command was sent on (`./same-target.ts`): never by ref from one view to another, since
 *   a client's refs are its own.
 * - **Whether a recorded answer stands** for the same act: `./answer-fits.ts`. How an answer reads,
 *   and when it says nothing changed: `./answer-reading.ts`.
 * - **Rows of one list** may be acted on in any order: `./row-place.ts`.
 * - What the recording cannot answer for a read or a move is told as one that found nothing and
 *   moved nowhere.
 */
export function environmentTraceStateDomain(environment: EnvironmentWithTrace, names: EnvironmentNames): ClientGatewayTraceStateDomain {
  const rules = environmentNodeRules(environment);
  const { trace } = environment;
  const sentCalls = new WeakMap<ClientGatewayTraceOperation, { sight: Sight; sent: EnvironmentSentCall | undefined }>();
  /** Each command is read once against the view it was sent on. */
  const sentOn = (operation: ClientGatewayTraceOperation, sight: Sight): EnvironmentSentCall | undefined => {
    const held = sentCalls.get(operation);
    if (held !== undefined && held.sight === sight) return held.sent;
    const sent = environmentSentCall(environment, names, rules, operation, sight);
    sentCalls.set(operation, { sight, sent });
    return sent;
  };
  const moveOf = (sent: EnvironmentSentCall): "absolute" | "relative" | undefined => (sent.mayLast ? undefined : trace?.viewMove?.(sent.call));
  const kindOf = (sent: EnvironmentSentCall | undefined): ClientGatewayTraceStateCallKind => {
    if (sent === undefined) return "act";
    if (sent.action.returns === "data" && !sent.lasts) return "read";
    return moveOf(sent) === undefined ? "act" : "page_move";
  };
  const sameTargets = (left: EnvironmentSentCall, leftSight: Sight, right: EnvironmentSentCall, rightSight: Sight): boolean =>
    left.targets.length === right.targets.length && left.targets.every((target, index) => {
      const other = right.targets[index]!;
      return target.path === other.path && environmentSameTarget(rules, { target, sight: EnvironmentSight.of(leftSight) }, { target: other, sight: EnvironmentSight.of(rightSight) });
    });
  const answered = (call: ClientGatewayTraceStateRecordedCall): EnvironmentAnsweredCall | undefined => {
    const sent = sentOn(call.operation, call.before);
    return sent === undefined ? undefined : { sent, acts: kindOf(sent) !== "read", before: EnvironmentSight.of(call.before), after: EnvironmentSight.of(call.after) };
  };
  /** Whether a recorded call's own answer landed: read once. */
  const landings = new WeakMap<ClientGatewayTraceStateRecordedCall, boolean>();
  const landed = (call: ClientGatewayTraceStateRecordedCall, reading: EnvironmentAnsweredCall): boolean => {
    const held = landings.get(call);
    if (held !== undefined) return held;
    const read = environmentAnswerReading(environment, call.answer, reading).outcome === "succeeded";
    landings.set(call, read);
    return read;
  };
  const comparedTexts = new WeakMap<EnvironmentSentCall, string>();
  const comparedText = (sent: EnvironmentSentCall): string => {
    const held = comparedTexts.get(sent) ?? environmentCanonicalText(sent.compared);
    comparedTexts.set(sent, held);
    return held;
  };
  const canonicalKey = (operation: ClientGatewayTraceOperation, sight?: Sight): string => {
    const sent = sentOn(operation, sight);
    if (sent === undefined) return operation.key;
    const targets = Object.fromEntries(sent.targets.map((target) => [target.path, target.ref]));
    return environmentCanonicalText({ actionType: operation.actionType, target: null, parameters: { ...sent.compared, ...targets } });
  };
  const domain: ClientGatewayTraceStateDomain = {
    normalisations: Object.freeze(trace?.comparedParams === undefined ? [TARGET_IDENTITY] : [TARGET_IDENTITY, COMPARED_PARAMS]),
    labelCall: (operation, sight) => kindOf(sentOn(operation, sight)),
    // A move made on a target can only be made where that target is.
    pageMoveForm: (operation, sight) => {
      const sent = sentOn(operation, sight);
      return sent !== undefined && sent.targets.length === 0 && moveOf(sent) === "absolute" ? "absolute" : "relative";
    },
    canonicalKey,
    // Without a list, two acts are siblings only on what reads exactly the same: a ref says nothing from one view to another.
    siblingKey: (operation, sight) => {
      const sent = sentOn(operation, sight);
      if (sent === undefined) return operation.key;
      const view = EnvironmentSight.of(sight);
      const targets = sent.targets.map(({ path, ref, node }, index) => [path, (index === 0 && view !== null && node !== undefined ? environmentRowPlace(rules, view, node) : null) ?? sent.call.nodes[path] ?? ref]);
      return environmentCanonicalText({ actionType: operation.actionType, targets, parameters: sent.compared });
    },
    waitMs: (operation, sight) => {
      const sent = trace?.waitMs === undefined ? undefined : sentOn(operation, sight);
      return sent === undefined ? null : trace?.waitMs?.(sent.call) ?? null;
    },
    readAnswer: (answer, call) => environmentAnswerReading(environment, answer, call === undefined ? undefined : answered(call)),
    isOneTimeLayerAct: (operation, _readBefore, call) => {
      const sent = sentOn(operation, call?.before);
      const before = EnvironmentSight.of(call?.before);
      const after = EnvironmentSight.of(call?.after);
      return sent !== undefined && !sent.mayLast && before !== null && after !== null && environmentTookAwayItsTarget(before, after, sent.targets);
    },
    handleScope: () => (operation) => operation,
    unansweredCall: (operation, sight) => (kindOf(sentOn(operation, sight)) === "act" ? null : { status: "succeeded", payload: {} }),
    computeRead: (operation, recorded, sight) => {
      const sent = trace?.computeRead === undefined ? undefined : sentOn(operation, sight);
      if (sent === undefined) return null;
      return environmentComputedRead(environment, sent.call, recorded.flatMap((read) => {
        const other = sentOn(read.operation, read.sight);
        return other !== undefined && sameTargets(sent, sight, other, read.sight) ? [{ read, params: other.call.params }] : [];
      }));
    },
    recordedAnswerFits: (operation, answer, between) => {
      const sent = sentOn(operation, between?.sight);
      const recorded = between === undefined ? undefined : answered(between.recorded);
      if (answer === null || between === undefined || sent === undefined || recorded === undefined || !recorded.acts) return true;
      const did = answer === between.recorded.answer ? landed(between.recorded, recorded) : environmentAnswerReading(environment, answer, recorded).outcome === "succeeded";
      return environmentActAnswerFits(rules, did, { sent, sight: EnvironmentSight.of(between.sight) }, { sent: recorded.sent, sight: recorded.before });
    },
    sightOf: environmentSightReader(environment, names),
    // What every same call shares: its action, its values and which of its parameters name targets.
    callGroup: ({ operation, sight }) => {
      const sent = sentOn(operation, sight);
      if (sent === undefined) return JSON.stringify([operation.actionType, operation.key]);
      return JSON.stringify([operation.actionType, comparedText(sent), sent.targets.map(({ path }) => path)]);
    },
    sameCall: (command, recorded) => {
      if (command.operation.actionType !== recorded.operation.actionType) return false;
      const left = sentOn(command.operation, command.sight);
      const right = sentOn(recorded.operation, recorded.before);
      if (left === undefined || right === undefined) return command.operation.key === recorded.operation.key;
      return comparedText(left) === comparedText(right) && sameTargets(left, command.sight, right, recorded.before);
    }
  };
  return Object.freeze(domain);
}

const TARGET_IDENTITY: ClientGatewayTraceStateNormalisation = Object.freeze({ id: "target_identity", why: "a target is the node its ref names in the view the command was sent on, found by identity in the recording's view: the client's refs are its own, so one node may have several and one ref may name several" });
const COMPARED_PARAMS: ClientGatewayTraceStateNormalisation = Object.freeze({ id: "compared_params", why: "parameters the environment says do not make one call another (trace.comparedParams); targets are never among them" });
