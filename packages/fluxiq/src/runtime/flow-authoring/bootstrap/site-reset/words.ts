// What the model is told when an undo of this build's own act is refused (t462).
// Since t775 a trial is judged against the state recorded just before it and
// the change asked for (user, 2026-10-27), so nothing here says acts are undone
// before a trial.
//
// The rest of these words -- the reset conditions a candidate build's trial
// refusal named, how an act settles, what a wrong target, an unproved undo, an
// act already back or a destination is told -- went with the candidate build
// and its reset ledger (t1114 B8b, B16). The refused undo is what is left: the
// permission check still answers a refused `undoes` call with it
// (`../action-permissions.ts`).
//
// Generic by rule: the words name no site, page, product or task, so they hold
// for any domain and never teach to a scenario (AGENTS.md, "Model guidance never
// teaches to the test").

/** The instructions a refused undo answers with. */
export const AUTOMATION_STUDIO_SITE_RESET_WORDS = Object.freeze({
  /** A refused undo changes nothing; the current reset conditions still decide what remains and whether a trial can run. */
  undoRefused(): string {
    return "That undo was not allowed, so nothing was done. Do not repeat the refused effect. "
      + "Keep to the current listed reset and settlement conditions; a refusal alone proves no restoration. "
      + "Undo another listed act through an allowed control, or end honestly naming the unresolved condition.";
  }
});
