import { deepFold } from "@fluxiq/contracts/json";
import { environmentNodeParamSites, environmentParamsWith, type EnvironmentAction, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioAttemptActNodeEvidence, AutomationStudioAttemptActTargets } from "../../../../runtime/answer-first/act-record/index.ts";
import { environmentNodeIdentityRecord, environmentViewNodes, type EnvironmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { environmentStepConsequences } from "../../dispatch/index.ts";
import { EnvironmentInvalidLastingActError } from "../../permission/index.ts";
import { environmentRowNodeRecord, environmentSavedNode, environmentShownWords, environmentTargetRules } from "../../targets/index.ts";
import { environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { readEnvironmentNodeCall } from "../run-node/index.ts";
import { environmentActedOnItem } from "../run-node/draft-facts/index.ts";
import { environmentActNodesMatch } from "./matches.ts";
import { environmentActNodeEvidence } from "./node-evidence.ts";
import { environmentActNodesAreOne } from "./told-apart.ts";

/**
 * The environment's word on the nodes its acts are on, for the record of what a
 * task did (`AutomationStudioAttemptActTargets`), so a lasting act is known again
 * when its node moved. A target is read wherever the action declares one, at any
 * depth, as the id the model named or as the identity record a step or a row
 * holds, and two are compared by the environment's own weights. It sends the
 * client nothing and shows the model nothing. `views` asks what a run's ids name
 * now, where they may be looked up at all; without it an id stands for nothing.
 */
export function environmentActTargets(context: EnvironmentCallContext, views: <Answer>(ask: () => Answer) => Answer | undefined, scope: { projectId: string; flowId: string }): AutomationStudioAttemptActTargets {
  const { environment, names, rules, store } = context;
  const actionOf = (actionId: string): { name: string; action: EnvironmentAction } | undefined => {
    const name = names.actionOf(actionId);
    const action = name === undefined ? undefined : environment.actions[name];
    return name === undefined || action === undefined ? undefined : { name, action };
  };
  /** A call's parameters, an id written as `{ "handle": "<id>" }` read as the id it means. */
  const paramsOf = (named: { name: string; action: EnvironmentAction }, actionId: string, parameters: JsonObject): JsonObject => {
    const reading = readEnvironmentNodeCall(named.name, actionId, named.action, { parameters });
    return reading.ok ? reading.call.params : parameters;
  };
  const newest = () => {
    const session = environmentClientSession(environment, store);
    return session.ok ? session.view : undefined;
  };
  return {
    read(actionId, given) {
      const named = actionOf(actionId);
      if (!named) return undefined;
      const parameters = paramsOf(named, actionId, given);
      const ids: Record<string, string> = {};
      const nodes: Record<string, AutomationStudioAttemptActNodeEvidence> = {};
      const called: string[] = [];
      for (const { path, value, above } of environmentNodeParamSites(named.action, parameters)) {
        if (above) continue;
        if (typeof value === "string") ids[path] = value;
        const record = recordOf(value);
        if (!record) continue;
        nodes[path] = environmentActNodeEvidence(environmentTargetRules(rules, named.action), record);
        const words = environmentShownWords.name(environment, record.attributes);
        if (words !== undefined) called.push(words);
      }
      const taken = Object.fromEntries([...Object.keys(ids), ...Object.keys(nodes)].map((path) => [path, undefined]));
      // What its action does not declare is never sent: how a saved step runs, what a model adds beside the parameters.
      const sent = Object.entries(environmentParamsWith(parameters, taken)).filter(([name]) => Object.hasOwn(named.action.params.shape, name));
      return { ids, nodes, inputs: Object.fromEntries(sent), names: called };
    },
    same(actionId, evidence) {
      const named = actionOf(actionId);
      return named !== undefined && environmentActNodesAreOne(environmentTargetRules(rules, named.action), evidence);
    },
    matches(actionId, evidence) {
      const named = actionOf(actionId);
      return named !== undefined && environmentActNodesMatch(environmentTargetRules(rules, named.action), evidence);
    },
    rowNodes: (row) => Object.values(row).flatMap(nodesIn),
    row: (row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, value === undefined ? value : withoutPlaces(value)])),
    consequences(actionId, parameters) {
      const named = actionOf(actionId);
      if (!named) return [];
      const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
      const sites = environmentNodeParamSites(named.action, parameters);
      for (const { path, value, above } of sites) {
        const record = above ? undefined : recordOf(value);
        if (record) nodes[path] = record.attributes;
      }
      try {
        return environmentStepConsequences(environment, { action: named.name, params: parameters, nodes }, [], Object.keys(nodes).length < sites.length);
      } catch (error) {
        // What it would do cannot be read, so the call itself is refused before anything is sent.
        if (error instanceof EnvironmentInvalidLastingActError) return [];
        throw error;
      }
    },
    item(actionId, parameters) {
      const of = actionOf(actionId);
      const view = newest();
      const [site] = of ? environmentNodeParamSites(of.action, paramsOf(of, actionId, parameters)) : [];
      if (!of || !view || !site || site.above) return undefined;
      const node = typeof site.value === "string" ? named(view, site.value) : alike(view, recordOf(site.value));
      return environmentActedOnItem(environment, view, node, of.name);
    },
    stands(id) {
      const view = newest();
      return view !== undefined && named(view, id) !== undefined;
    }
  };

  /** The node of the view an id of the run names. */
  function named(view: EnvironmentView, id: string): EnvironmentNode | undefined {
    return views(() => context.views.standing(scope, view, id));
  }

  /** The one node of the view that reads exactly as the record does, place and all. */
  function alike(view: EnvironmentView, record: EnvironmentNodeIdentityRecord | undefined): EnvironmentNode | undefined {
    if (!record) return undefined;
    const read = reads(record);
    const found = environmentViewNodes(view).filter((node) => reads(environmentNodeIdentityRecord(rules, node)) === read);
    return found.length === 1 ? found[0] : undefined;
  }

  /** Every row node a value holds. */
  function nodesIn(value: JsonValue | undefined): AutomationStudioAttemptActNodeEvidence[] {
    const found: AutomationStudioAttemptActNodeEvidence[] = [];
    // What is left to read, the next one last: a list rather than calls inside calls, so depth never matters.
    const left: (JsonValue | undefined)[] = [value];
    while (left.length > 0) {
      const at = left.pop();
      if (typeof at !== "object" || at === null) continue;
      const record = environmentRowNodeRecord(at);
      if (record) found.push(environmentActNodeEvidence(rules, record));
      else {
        const inner = Object.values(at);
        for (let index = inner.length - 1; index >= 0; index -= 1) left.push(inner[index]);
      }
    }
    return found;
  }

  /** A value with every row node in it written as what says which node it is. */
  function withoutPlaces(whole: JsonValue): JsonValue {
    return deepFold<JsonValue | undefined, JsonValue | undefined>(whole, (value) => {
      if (Array.isArray(value)) return { inner: value, close: (items) => items as JsonValue[] };
      if (typeof value !== "object" || value === null) return { result: value };
      const record = environmentRowNodeRecord(value);
      if (record) return { result: { rowNode: Object.values(environmentActNodeEvidence(rules, record)).map(({ text }) => text) } };
      const names = Object.keys(value);
      return { inner: Object.values(value), close: (items) => Object.fromEntries(names.map((name, at) => [name, items[at]])) as JsonObject };
    })!;
  }
}

/** The identity record a target holds, as a step saved it or as a row gave it. */
function recordOf(value: unknown): EnvironmentNodeIdentityRecord | undefined {
  return environmentSavedNode(value) ?? environmentRowNodeRecord(value);
}

/** A record as one text, whatever order its attributes were written in. */
function reads({ attributes }: EnvironmentNodeIdentityRecord): string {
  return JSON.stringify(Object.keys(attributes).sort().map((name) => [name, attributes[name]]));
}
