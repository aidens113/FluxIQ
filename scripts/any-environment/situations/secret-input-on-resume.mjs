// A run with a secret input ends waiting, the engine is started again, and the run is carried on.
//
// What a developer expects: the engine never keeps a secret input, so a run it reads back after a
// restart goes on only once the secret is given again. A resume without it is refused in plain
// words and does nothing; a resume with it finishes the task with that secret; and the secret is in
// no file the engine, the client or the run wrote, and so in no model request, since every request
// of a simulated run is written to the run's folder.
//
// The first run is given a budget that pays for one decision only, so it ends before the step that
// needs the secret, with a handle to carry it on.

import { filesHolding, plainRun } from "../worlds/orders/around-runs.mjs";
import { TYPED_WITHHELD } from "../worlds/orders/desk.mjs";

/** Dollars for the first run: a simulated call costs $0.001, so this pays for one decision and not for two. */
const ONE_DECISION = 0.0015;

/** Typing into a field that keeps a secret always ends "unknown" in Core, whatever its client says (WD-6), so a Flow with a secret input cannot finish. */
const WD6 = { task: "defect WD-6", why: "Core judges the effect of an act on a node that keeps a secret as unknown, so the step that types the secret input fails as unknown even though the client answered succeeded (environments/evidence/run-node/effect/act-effect.ts:20, call-outcome/did.ts:46)." };

const said = (outcome) => [outcome.error?.code, outcome.error?.message, outcome.waitingFor, outcome.endingCause].filter(Boolean).join(" | ");

export default {
  about: "a run with a secret input ends waiting, the engine is started again, and the run goes on only once the secret is given again",
  world: "orders",
  task: "sign-off",
  async play({ stage, task, run, row, say }) {
    const [first, other] = task.inputs.map((each) => each.passphrase);
    await stage.start();

    say("a run with the secret input and a budget for one decision");
    const waits = await plainRun(stage, task, "run-that-waits", { inputs: { passphrase: first }, overrides: { budgetUsd: ONE_DECISION } });
    const handle = waits.outcome.resumeHandle;
    say(`it ended "${waits.outcome.status}"${said(waits.outcome) ? `: ${said(waits.outcome)}` : ""}`);
    row("1 ends waiting", waits.outcome.status === "budget_out" && typeof handle === "string" && waits.acts.length === 0, [
      `The run ended "${waits.outcome.status}" ${typeof handle === "string" ? "with" : "without"} a handle to carry it on, after ${waits.acts.length} act(s) at the client. It was to end "budget_out" with a handle, before any act.${said(waits.outcome) ? ` It said: ${said(waits.outcome)}` : ""}`
    ]);
    if (typeof handle !== "string") return;

    say("stopping the engine and starting it again on the same data folder");
    await stage.engine.restart();

    say("carrying the run on without the secret");
    const without = await plainRun(stage, task, "resume-without-the-secret", { resume: { handle, addBudgetUsd: 1 } });
    say(`it ended "${without.outcome.status}"${said(without.outcome) ? `: ${said(without.outcome)}` : ""}`);
    row("2 refused without the secret", without.outcome.status === "refused" && /secret/iu.test(said(without.outcome)) && without.acts.length === 0, [
      `The resume without the secret ended "${without.outcome.status}" after ${without.acts.length} act(s) at the client. It was to be refused, in words that say the secret inputs are needed again, with nothing done.${said(without.outcome) ? ` It said: ${said(without.outcome)}` : ""}`
    ]);

    // The task's own oracle speaks for this one: the passphrase put into the field is the one given here, and the day is signed off by its keyholder.
    await run(1, { label: "3 resumed with the secret", inputs: { passphrase: first }, resume: { handle, addBudgetUsd: 1, secretInputs: { passphrase: first } }, expect: { status: "achieved", path: undefined, calls: undefined }, pendingOn: WD6 });

    // The Flow the resumed run learned holds no secret, so a later run needs its own, and puts that one in.
    await run(2, { label: "4 replay with the other keyholder's", inputs: { passphrase: other }, pendingOn: WD6 });

    say("stopping the client and the engine, then searching every file of the stage for the two passphrases");
    await stage.client.stop();
    await stage.engine.stop();
    const proof = filesHolding(stage.directory, TYPED_WITHHELD);
    row("5 the search finds what is there", proof.found.length > 0, [`The search did not find the words the act log holds in place of typed text, in ${proof.searched} files, so it proves nothing.`]);
    for (const [name, passphrase] of [["first", first], ["other", other]]) {
      const search = filesHolding(stage.directory, passphrase);
      row(`6 the ${name} passphrase is in no file`, search.found.length === 0 && search.unread.length === 0, [
        ...(search.found.length > 0 ? [`The passphrase was found in ${search.found.length} place(s) of the ${search.searched} files searched: ${search.found.join("; ")}.`] : []),
        ...(search.unread.length > 0 ? [`${search.unread.length} file(s) could not be read, so they are not known to be clean: ${search.unread.join("; ")}.`] : [])
      ], search.found.length > 0 ? { task: "held finding WD-H1", why: "A secret was found in a file the stage wrote. The finding is held until it is fixed; it is not written here." } : undefined);
    }
  }
};
