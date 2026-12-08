import type { NeedHandlerRegistration } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioHandOffs } from "./hand-offs/index.ts";
import type { HandOffSend } from "./send/index.ts";

/** An HTTP hand-off registration, as a settings layer registers it. */
export type AutomationStudioHttpNeedHandlerRegistration = Extract<NeedHandlerRegistration, { use: "http" }>;

/** What the HTTP hand-off handler needs from the engine it runs in. */
export type AutomationStudioHttpNeedHandlerDeps = {
  /**
   * The value of the stored secret a registration names by `secretRef`, or `undefined` when there
   * is none. Required: Core's secret store opens a value only for a person's password or a
   * management proof, so the engine binds this to whatever authority it holds for handler secrets.
   */
  resolveSecret(ref: string): Promise<string | undefined>;
  /** The hand-offs this engine holds open; the same instance its callback listener settles. */
  handOffs: AutomationStudioHandOffs;
  /** The engine's own public origin, which the endpoint calls back, as `https://engine.example`. */
  callbackBase: string;
  /** The transport. Default: `createGuardedHandOffSend()`, this engine's profile and the system resolver. */
  fetch?: HandOffSend | undefined;
  now?: (() => number) | undefined;
  /** The waits before each retry. Default 1, 2 and 4 seconds. */
  retryWaitsMs?: readonly number[] | undefined;
};
