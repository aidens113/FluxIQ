// Why a run cannot be bound to the Flow its `context.flowId` names (t1114 B13): thrown while registering, before
// anything is written, and answered to the caller in these words (`../target-of.ts`).

export class FluxNodeBoundFlowRefused extends Error {
  constructor(readonly words: string) {
    super(`fluxnode.bound_flow_refused: ${words}`);
    this.name = "FluxNodeBoundFlowRefused";
  }
}
