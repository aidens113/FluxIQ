/**
 * Where a client reaches a FluxIQ server and how it proves who it is.
 *
 * This is the shape task t1114 freezes as `FluxIQServerConnection` in
 * `packages/contracts/src/connection/`; the lead swaps this declaration for
 * that import when the two land together. The `url` field name is the frozen
 * wire shape.
 *
 * - `url` omitted: the local engine on this machine.
 * - `credential` omitted: the client asks to be paired and a person approves it.
 */
export type FluxIQServerConnection = {
  url?: string;
  credential?:
    | { kind: "api-key"; key: string }
    | { kind: "paired-client"; token: string }
    | { kind: "panel-session" };
};
