// The kiosk's compiled parts over a fake client, for tests that drive one part
// without a FluxIQ instance.

import { environmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { createEnvironmentDispatcher } from "../dispatch/index.ts";
import { EnvironmentRunViews, type EnvironmentCallContext } from "../evidence/index.ts";
import { environmentNames } from "../names/index.ts";
import { EnvironmentViewStore } from "../views/index.ts";
import { fakeKioskClient, type FakeKioskClient } from "./fake-client.ts";
import { kioskEnvironment } from "./made-up-environment.ts";

export function kioskContext(): EnvironmentCallContext & { client: FakeKioskClient } {
  const client = fakeKioskClient();
  const environment = kioskEnvironment;
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, client);
  store.listen();
  return { environment, rules, names, store, port: client, views: new EnvironmentRunViews(rules), client, dispatch: createEnvironmentDispatcher({ environment, rules, names, store, port: client }) };
}
