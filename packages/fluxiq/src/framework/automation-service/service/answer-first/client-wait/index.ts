// An attempt whose runtime acts through clients, with none connected: it waits for the person who can connect one.
export type { AutomationRuntimeClients, AutomationRuntimeClientsCarrier } from "./runtime-clients.ts";
export { automationStudioAnswerFirstClientsOf } from "./clients-of.ts";
export { automationStudioAnswerFirstClientMissing } from "./waits.ts";
export { automationStudioAnswerFirstStepsNeedClient } from "./steps-need-client.ts";
export { AutomationStudioAnswerFirstClientLeft } from "./client-left.ts";
export { automationStudioAnswerFirstClientWatch, type AutomationStudioAnswerFirstClientWatch } from "./round-watch.ts";
export { automationStudioAnswerFirstLeftAnswers } from "./left-answer.ts";
export { automationStudioAnswerFirstWaitsAtStart } from "./at-start.ts";
