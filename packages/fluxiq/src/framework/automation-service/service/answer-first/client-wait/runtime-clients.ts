/**
 * The clients a runtime sees and acts through, as the runtime itself says. A runtime that acts through clients carries
 * this as `clients` on its evidence binding or on its host boundary, whichever of the two knows them; one that needs no
 * client (it acts by itself, or holds only data) carries none, and its work never waits for one.
 */
export type AutomationRuntimeClients = {
  /** What a person does when none is connected, in the environment's own words: "Connect a Kiosk client, then carry this on." */
  readonly connect: string;
  /** Whether a client the runtime could act through is connected now, for the run whose call this is. Never throws and never waits. */
  connected(): boolean;
};

/** What carries it (`AutomationRuntimeClients`). */
export type AutomationRuntimeClientsCarrier = { readonly clients?: AutomationRuntimeClients | undefined };
