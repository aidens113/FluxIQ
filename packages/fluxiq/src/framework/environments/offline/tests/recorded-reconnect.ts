// A kiosk exploration recorded while its client leaves and comes back (t1142), as `./recorded-kiosk.ts` records one
// that stays: the real gateway, its tap and a paired client that reconnects with its token.

import type { ClientGatewayReconcileAnswer } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayActionResult } from "../../../../client-gateway/index.ts";
import { recordReconnecting, type Shown } from "../../../../client-gateway/trace-matcher/tests/reconnecting-episode.ts";
import type { OpenTrace } from "../../../../client-gateway/tests/trace-tap-support.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import type { RecordedKioskAct } from "./recorded-kiosk.ts";

const names = environmentNames(kioskEnvironment);

export type ReconnectingKiosk = {
  act(act: RecordedKioskAct): Promise<void>;
  /** An act whose answer never comes; `then` runs before the wait for it ends. What the run was told. */
  lost(act: Pick<RecordedKioskAct, "action" | "params">, then: () => Promise<void>): Promise<ClientGatewayActionResult>;
  show(view: EnvironmentView): Promise<void>;
  leave(): void;
  comeBack(view?: EnvironmentView): Promise<void>;
};

/** Records one exploration that began on `start`; `kept` is what the client says became of an act whose answer was lost. */
export function recordedReconnect(traceId: string, start: EnvironmentView, drive: (kiosk: ReconnectingKiosk) => Promise<void>, kept?: (commandId: string) => ClientGatewayReconcileAnswer): Promise<OpenTrace> {
  return recordReconnecting({
    traceId, domainId: kioskEnvironment.id, start: shown(start), ...(kept === undefined ? {} : { kept }),
    drive: (client) => drive({
      act: async (act) => {
        const { view, data, ...answer } = act.answer;
        await client.act(command(act), { ...answer, payload: { ...(view === undefined ? {} : { view }), ...(data === undefined ? {} : { data }) } as unknown as JsonObject });
        for (const next of act.then ?? []) await client.show(shown(next));
      },
      lost: (act, then) => client.lost(command(act), then),
      show: (view) => client.show(shown(view)),
      leave: () => client.leave(),
      comeBack: (view) => client.comeBack(view === undefined ? undefined : shown(view))
    })
  });
}

function command(act: Pick<RecordedKioskAct, "action" | "params">) {
  return { actionType: names.action(act.action), parameters: act.params, target: { ref: String(act.params.target ?? "") }, lasting: act.action === "pay" };
}

function shown(view: EnvironmentView): Shown {
  return { metadata: { domainId: kioskEnvironment.id, inputId: names.viewInput }, state: { view: view as unknown as JsonObject } };
}
