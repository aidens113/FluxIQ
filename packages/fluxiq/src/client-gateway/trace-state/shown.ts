// What a recording's messages say the client showed, each read once by the domain
// (`./sights.ts`), when it is first asked for: what each recorded call was sent on, and, for a
// run answered from the recording, what it shows once some of them were fed to it.

import type { ClientGatewayTraceEvent } from "../trace/index.ts";
import { clientGatewayTraceStateSightAt } from "./sights.ts";
import type { ClientGatewayTraceStateDomain, ClientGatewayTraceStateSight } from "./types.ts";

export class ClientGatewayTraceStateShown {
  private readonly bySequence: ReadonlyMap<number, ClientGatewayTraceEvent>;
  private readonly read = new Map<number, ClientGatewayTraceStateSight | null | undefined>();

  constructor(events: readonly ClientGatewayTraceEvent[], private readonly domain: Pick<ClientGatewayTraceStateDomain, "sightOf">) {
    this.bySequence = new Map(events.map((event) => [event.sequence, event]));
  }

  /** What the message recorded at `sequence` says; `undefined` when it says nothing of what the client shows. */
  at(sequence: number): ClientGatewayTraceStateSight | null | undefined {
    if (this.read.has(sequence)) return this.read.get(sequence);
    const event = this.bySequence.get(sequence);
    const said = event === undefined ? undefined : clientGatewayTraceStateSightAt(event, this.domain);
    this.read.set(sequence, said);
    return said;
  }

  /** What a run that began on `start` shows, each time it is asked with the recorded messages fed so far, oldest first: each message is read once. */
  run(start: ClientGatewayTraceStateSight | null): (delivered: readonly number[]) => ClientGatewayTraceStateSight | null {
    let showing = start;
    let read = 0;
    return (delivered) => {
      for (; read < delivered.length; read += 1) {
        const said = this.at(delivered[read]!);
        if (said !== undefined) showing = said;
      }
      return showing;
    };
  }
}
