// The work header above the composer: state, ticking time, cost and the one
// Stop, with the current step in one line. The chat mounts one and updates it.
export { costWords, NEAR_LIMIT, type CostWords } from "./cost-words.ts";
export { createElapsedClock, type ElapsedClock } from "./elapsed-clock.ts";
export { formatElapsed } from "./format-elapsed.ts";
export { createWorkHeaderView, type WorkHeaderOptions, type WorkHeaderUpdate, type WorkHeaderView } from "./work-header-view.ts";
export { workHeaderModel, type WorkHeaderInput, type WorkHeaderModel, type WorkMeter } from "./work-header-model.ts";
export { askOffersStop } from "./ask-offers-stop.ts";
export { meterOfOutcomes } from "./meter-of-outcomes.ts";
export { savedOfOutcomes } from "./saved-of-outcomes.ts";
export { attemptEnded } from "./attempt-ended.ts";
export { statusLineParts, statusLineText, STATUS_TIMER_AFTER_MS, type StatusLine, type StatusLineParts } from "./status-line.ts";
