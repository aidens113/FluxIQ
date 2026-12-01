import type { ClientGatewayReportedActionResult } from "../action/index.ts";
import type { ClientGatewayReconcileState } from "./state.ts";

/**
 * A client's answer to `server.reconcile_command`. `result` is present only on
 * `landed`.
 *
 * `lasting`, on `unknown` only: whether the act could have made a lasting
 * change, as the client's own definition of that action says. `false` means
 * making it again cannot do anything twice, so Core settles it as a failure
 * that did nothing and its ordinary retry follows. `true` or absent, Core holds
 * it back as ambiguous and never makes it again.
 */
export type ClientGatewayReconcileAnswer = {
  commandId: string;
  state: ClientGatewayReconcileState;
  result?: ClientGatewayReportedActionResult;
  lasting?: boolean;
};
