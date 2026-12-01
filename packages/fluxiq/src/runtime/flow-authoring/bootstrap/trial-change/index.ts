// Barrel for judging a trial by its change (t775): the contracts, the pure
// delta of one witness from before to after, the proof a part's typed effect
// gets from its witnesses, Core's closed findings over the change, the bounded
// packet the judge sees, and (phase D1) a live trial's steps, witnesses, the
// read log a ledger keeps for them, the before and after readings, and the
// session a trial gate's reset begins and its trial port finishes; (t787) the
// acts attributed each at its own control's place, a loop's passes each at its
// own item, and what of a trial's change contradicts its yes, which a trial
// gate never takes as a pass; (t791) the steps a trial runs with no witness,
// and the gap they leave in what Core read, said to the judge; (t796) the
// steps a trial never ran on some passes, read against each part's acting
// steps, which make a part whose act never ran `not_run`.
export * from "./acts.ts";
export * from "./after-read.ts";
export * from "./contracts.ts";
