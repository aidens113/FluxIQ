// What a recording's messages say the client showed, each read once by the domain
// (`./sights.ts`): what each recorded call was sent on, and, for a run answered from the
// recording, what it shows once some of them were fed to it.

import type { ClientGatewayTraceEvent } from "../trace/index.ts";
import { clientGatewayTraceStateSightAt } from "./sights.ts";
import type { ClientGatewayTraceStateDomain, ClientGatewayTraceStateSight } from "./types.ts";

export class ClientGatewayTraceStateShown {
  private readonly bySequence = new Map<number, ClientGatewayTraceStateSight | null>();

  constructor(events: readonly ClientGatewayTraceEvent[], domain: Pick<ClientGatewayTraceStateDomain, "sightOf">) {
    for (const event of events) {
      const said = clientGatewayTraceStateSightAt(event, domain);
      if (said !== undefined) this.bySequence.set(event.sequence, said);
    }
  }

  /** What the message recorded at `sequence` says; `undefined` when it says nothing of what the client shows. */
  at(sequence: number): ClientGatewayTraceStateSight | null | undefined {
    return this.bySequence.get(sequence);
  }

  /** What a run that began on `start` shows once the recorded messages `delivered` were fed, oldest first. */
  after(delivered: readonly number[], start: ClientGatewayTraceStateSight | null): ClientGatewayTraceStateSight | null {
    for (let index = delivered.length - 1; index >= 0; index -= 1) {
      const said = this.bySequence.get(delivered[index]!);
      if (said !== undefined) return said;
    }
    return start;
  }
}
