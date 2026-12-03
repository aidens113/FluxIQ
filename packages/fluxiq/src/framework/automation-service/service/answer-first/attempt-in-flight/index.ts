// The task attempts one service is running: how many, the place each holds and its host may take back (t1131 H-3), and
// how a closing service stops them and waits for them (t1125).
export { closeAutomationStudioTaskAttempts } from "./close.ts";
export { AutomationStudioTaskAttemptClosed } from "./closed-error.ts";
export { automationStudioTaskAttemptClosingCancellation } from "./closing-cancellation.ts";
export { automationStudioTaskAttemptsInFlight } from "./count.ts";
export { automationStudioTaskAttemptsHeldOf } from "./held-of.ts";
export { AutomationStudioTaskAttemptParked } from "./parked-error.ts";
export { AutomationStudioTaskAttemptPlace } from "./place.ts";
export { automationStudioServiceTaskAttemptsOf, type AutomationStudioTaskAttemptsHeld } from "./service-attempts.ts";
export { automationStudioTaskAttemptStoppedWords } from "./stopped-words.ts";
export { trackAutomationStudioTaskAttempt } from "./track.ts";
export { automationStudioTaskAttemptUntilClosing } from "./until-closing.ts";
