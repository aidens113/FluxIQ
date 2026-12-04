// A kiosk whose controls also say what covers them and which controls are
// hidden, over the same fake client: the kiosk of `../../tests/` with one more
// attribute, for tests of what the model reads of other nodes.

import { defineEnvironment, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioDomainBuildState } from "../../../../runtime/flow-authoring/domain-build-state/index.ts";
import { createEnvironmentDispatcher } from "../../dispatch/index.ts";
import { environmentNames } from "../../names/index.ts";
import { fakeKioskClient, type FakeKioskClient } from "../../tests/fake-client.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { EnvironmentViewStore } from "../../views/index.ts";
import { EnvironmentRunViews, type EnvironmentCallContext } from "../index.ts";

export const coveredKiosk = defineEnvironment({
  id: kioskEnvironment.id,
  title: kioskEnvironment.title,
  runtime: kioskEnvironment.runtime,
  attributes: { ...kioskEnvironment.attributes, "covered-by": { showToModel: true, modelFormat: "node" } },
  identity: kioskEnvironment.identity,
  actions: { ...kioskEnvironment.actions },
  recording: {},
  guidance: { instructions: "The kiosk shows one screen at a time." },
  words: kioskEnvironment.words
});

/** One context over the covered kiosk, its runs kept in `storage` when one is given. */
export function coveredKioskContext(storage?: AutomationStudioDomainBuildState): EnvironmentCallContext & { client: FakeKioskClient } {
  const client = fakeKioskClient();
  const environment = coveredKiosk;
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, client);
  store.listen();
  const views = storage === undefined ? new EnvironmentRunViews(rules) : new EnvironmentRunViews(rules, () => storage);
  return { environment, rules, names, store, port: client, views, client, dispatch: createEnvironmentDispatcher({ environment, rules, names, store, port: client }) };
}

/** A checkout with a notice over Pay, and a closed menu holding a Refund control. */
export function coveredScreen(over: { generation?: string; covered?: boolean; tickets?: number; context?: Record<string, string> } = {}): EnvironmentView {
  const at = over.generation ?? "1";
  const node = (name: string, attributes: EnvironmentNode["attributes"], actions: readonly string[] = []): EnvironmentNode => ({ ref: `ref-${name}-${at}`, attributes, ...(actions.length ? { actions } : {}) });
  return {
    settled: true,
    ...(over.context === undefined ? {} : { context: over.context }),
    nodes: [
      node("pay", { role: "button", text: "Pay", handle: "pay", ...(over.covered === false ? {} : { "covered-by": `ref-notice-${at}` }) }, ["tap", "pay"]),
      node("notice", { role: "dialog", text: "Closing soon", handle: "notice" }, ["tap"]),
      { ...node("menu", { role: "menu", text: "More", handle: "menu" }), hidden: true, children: [node("refund", { role: "button", text: "Refund", handle: "refund" }, ["tap"])] },
      ...Array.from({ length: over.tickets ?? 0 }, (_, index) => node(`ticket-${index}`, { role: "row", text: `Ticket number ${index}`, handle: `ticket-${index}` }, ["tap"]))
    ]
  };
}
