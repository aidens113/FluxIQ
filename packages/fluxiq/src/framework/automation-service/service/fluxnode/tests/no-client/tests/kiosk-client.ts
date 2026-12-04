// The kiosk lane's client leaving and coming back (`framework/tests/kiosk-fluxnode-lane.ts`): the session its gateway holds
// is closed, as it is when a client's program ends, and later the same client connects again on a session of its own and
// shows the screen it stands on. What the lane's model was asked is counted across every run.

import { CLIENT_GATEWAY_PROTOCOL_VERSION } from "../../../../../../../client-gateway/index.ts";
import type { ClientGatewayClientMessage } from "@fluxiq/contracts/client-gateway";
import type { KioskLane } from "../../../../../../tests/kiosk-fluxnode-lane.ts";

export type KioskClientPresence = {
  /** The client goes, whatever it was doing. */
  leave(): void;
  /** It connects again, paired by the kiosk's owner, and shows its screen. */
  comeBack(): Promise<void>;
};

export function kioskClientPresence(lane: KioskLane): KioskClientPresence {
  const gateway = lane.fluxiq.programs.clientGateway;
  let sessionId = lane.sessionId;
  let message = 0;
  return {
    leave: () => { gateway.disconnect(sessionId, "The test client left."); },
    comeBack: async () => {
      const session = gateway.connect({ socket: { send: (raw) => { void lane.client.receive(JSON.parse(raw) as { type: string; payload?: unknown }); } } });
      sessionId = session.sessionId;
      const here = session.sessionId;
      // Back once its screen reached Core, not once its pairing was approved: the client sends its screen after it hears it
      // is ready, and a run carried on before that finds no client, as it should (`environments/evidence/environment-clients.ts`).
      let shown!: () => void;
      const showing = new Promise<void>((resolve) => { shown = resolve; });
      const stopListening = gateway.onEvent((event) => { if (event.type === "client.state_update" && event.session.sessionId === here) shown(); });
      try {
        await lane.client.attach({ send: async (type, payload) => {
          message += 1;
          await gateway.receive(here, { id: `kiosk.back.${here}.${message}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type, payload } as ClientGatewayClientMessage);
        } });
        const pairing = gateway.snapshot().pairings.find((each) => each.requestedBySessionId === here);
        if (!pairing) throw new Error("the kiosk client asked for no pairing");
        await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "kiosk.owner" });
        await showing;
      } finally {
        stopListening();
      }
    }
  };
}
