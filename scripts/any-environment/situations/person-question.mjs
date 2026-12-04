// The program answers a question for a person: yes, no, and not at all.
//
// A run asks its one permission question as it starts (`context.confirmActs: "at_start"`). Core asks
// only about what is dangerous (paying money, sending, deleting), never about a plain change, so the
// hub's door lock cannot show this: the orders desk's refund and slip-discarding are the acts asked
// about. Core holds the answer for the Flow ("for this whole chat, including when the task runs
// again"), so each scenario uses a Flow of its own. What a developer expects:
//
// - no: the run is asked once, makes no act, does not hang, and says in plain words that it was not allowed;
// - no answerer at all: the run waits for a person (`waiting_for_person`, with a handle to carry it
//   on), makes no act, and can be answered later by carrying it on, with yes, after which it achieves;
// - after a yes, a replay of the Flow asks nothing and makes no model call.

import { beside, endedLine, eventsIn, plainRun, said, until, verdict } from "../lib/situations/parts.mjs";
import { loadTask } from "../lib/worlds.mjs";

/** Words that would show a message was written for a program's author and not for the person. */
const NOT_PLAIN = /undefined|\[object|\bnull\b|TypeError|\bat \S+:\d+/u;
const ASK_AT_START = { confirmActs: "at_start" };
/** Core holds a person's answer for a Flow ("your answer holds for this whole chat, including when the task runs again"), so each scenario gets a Flow of its own. */
const NEVER_PARKS = { task: "defect WF-4", why: "A permission question nobody answers does not end the run waiting for a person: after two minutes the run goes on as if refused and keeps spending model calls." };
const NO_SAYS_STOPPED = { task: "defect WF-9", why: "A person's no ends the run as stopped, and its only words are the offline engine's \"You stopped the task\"; nothing says the person did not allow it." };
const STOPPED_RUN_LEAVES_NO_SESSION = { task: "defect WF-2", why: "The run that nobody answered ended without a session view in its recording, so the next run of the Flow fails offline_engine_failed (incomplete_capture), as in WF-2 and WF-5." };
const REPLAY_ASKS_NOTHING = { task: "defect WF-3", why: "A replay of a Flow whose run asked its permission question at start still makes a model call (the read of the instruction), though nothing is asked again." };

export default {
  about: "a person's question about throwing away or paying money back is answered no, left unanswered and answered later with yes",
  world: "orders",
  task: "refund-part",
  async play({ stage, task, run, row, say }) {
    await stage.start();
    const slip = await loadTask(stage.world, "reprint-slip");
    const [waitInputs, , , replayInputs] = task.inputs;
    const ledger = async () => (await stage.client.state()).refunds.length;
    const asks = (folder) => eventsIn(folder).filter((event) => event.type === "person_needed");

    // No: a task that throws a slip away, answered no.
    const beforeNo = await stage.client.state();
    say("running the slip task as the person who says no");
    const no = await plainRun(stage, slip, "answered-no", { context: ASK_AT_START, answer: { outcome: "declined", note: "A program may not throw anything away." } });
    say(`the run ${endedLine(no)}`);
    const afterNo = await stage.client.state();
    row("1 no: it was asked once, as the run started, need confirm", asks(no.folder).length === 1 && asks(no.folder)[0].need === "confirm", [
      `The run told the program of ${asks(no.folder).length} question(s) for a person (${asks(no.folder).map((event) => event.need).join(", ")}).`
    ]);
    row("1 no: no act was made and the desk is as it was", no.acts.length === 0 && JSON.stringify(afterNo.orders) === JSON.stringify(beforeNo.orders), [
      `The run made ${no.acts.length} act(s): ${no.acts.map((act) => `${act.action} ${JSON.stringify(act.params)}`).join("; ")}.`
    ]);
    row("1 no: the run did not achieve, and ended", !["achieved", "program_failed", "refused"].includes(no.outcome.status), [`The run ended "${no.outcome.status}": ${said(no.outcome) || "no words"}.`]);
    row("1 no: it says in plain words that it was not allowed", /allow|permission|declin|refus|not do|said no|did not|may not|not given/iu.test(said(no.outcome)) && !NOT_PLAIN.test(said(no.outcome)), [
      `What the run said was: ${said(no.outcome) || "nothing"}. A developer should be told that the person did not allow it.`
    ], NO_SAYS_STOPPED);
    row("1 no: the question reads as a question", asks(no.folder).length === 1 && typeof asks(no.folder)[0].reason === "string" && asks(no.folder)[0].reason.length > 10 && !NOT_PLAIN.test(asks(no.folder)[0].reason), [
      `The question was: ${JSON.stringify(asks(no.folder)[0]?.reason)}.`
    ]);

    // Nobody to answer: a task that pays money back.
    say("running the refund task with no answerer");
    const beforeWait = await stage.client.state();
    const troubles = [];
    // Core says when it gives up on the question (`waitUntil` of the event, ten minutes on). A run that is still going a little after that is stopped here, so a run that never parks does not spend model calls for ever.
    const nobody = await plainRun(stage, task, "unanswered", {
      inputs: waitInputs,
      context: ASK_AT_START,
      unanswered: true,
      during: beside(troubles, say, async ({ program, folder, ended }) => {
        let over = false;
        ended.then(() => { over = true; });
        await until("the run to ask its question", () => over || eventsIn(folder).some((event) => event.type === "person_needed"), 120_000);
        if (over) return;
        const giveUpAt = eventsIn(folder).find((event) => event.type === "person_needed").waitUntil;
        say(`the question waits until ${new Date(giveUpAt).toISOString().slice(11, 19)} for an answer`);
        await until("the question to time out or the run to end", () => over || Date.now() > giveUpAt + 5_000, giveUpAt - Date.now() + 60_000);
        if (over) return;
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        if (!over) {
          say("the run went on after the question timed out; stopping it");
          await program.ask("stop");
        }
      })
    });
    say(`the run ${endedLine(nobody)}`);
    row("2 unanswered: it waits for a person", nobody.outcome.status === "waiting_for_person" && nobody.outcome.waitingReason === "person", [
      `The run ended "${nobody.outcome.status}" with the reason "${nobody.outcome.waitingReason ?? "none"}": ${said(nobody.outcome) || "no words"}.`
    ], NEVER_PARKS);
    row("2 unanswered: it says what it waits for in plain words", typeof nobody.outcome.waitingFor === "string" && nobody.outcome.waitingFor.length > 10 && !NOT_PLAIN.test(nobody.outcome.waitingFor), [`It waits for: ${JSON.stringify(nobody.outcome.waitingFor)}.`], NEVER_PARKS);
    row("2 unanswered: it left a handle and made no act", typeof nobody.outcome.resumeHandle === "string" && nobody.acts.length === 0, [
      `The handle is ${typeof nobody.outcome.resumeHandle}, and the run made ${nobody.acts.length} act(s).`
    ], NEVER_PARKS);

    // Answered later, yes: carried on, with an answerer.
    if (typeof nobody.outcome.resumeHandle === "string") {
      say("carrying the waiting run on, now with an answerer who says yes");
      const later = await plainRun(stage, task, "answered-later", { resume: { handle: nobody.outcome.resumeHandle }, answer: "done" });
      say(`the run ${endedLine(later)}`);
      const afterLater = await stage.client.state();
      const verdictLater = verdict(task, { before: beforeWait, after: afterLater, acts: later.acts, result: later.outcome, inputs: waitInputs });
      row("3 answered later: it achieves, with the one refund", later.outcome.status === "achieved" && verdictLater.ok, [
        `The run ended "${later.outcome.status}": ${said(later.outcome) || "no words"}.`, ...verdictLater.reasons
      ]);
      row("3 answered later: the question was put to the program again to answer", asks(later.folder).length === 1, [`The resumed run told the program of ${asks(later.folder).length} question(s) for a person.`]);
    } else {
      row("3 answered later: it achieves, with the one refund", false, ["There was no handle to carry the run on with."], NEVER_PARKS);
      // The refund is still asked for, answered yes at once, so the Flow is learned and the replay below can be held to its rows.
      await run(1, { label: "3 asked, answered yes", inputs: waitInputs, context: ASK_AT_START, answer: "done", expect: { status: "achieved", path: undefined, calls: undefined }, pendingOn: STOPPED_RUN_LEAVES_NO_SESSION });
    }
    row("the situation's own waits and stops went as planned", troubles.length === 0, troubles);
    row("4 the ledger holds the one refund asked for", (await ledger()) === (beforeWait.refunds.length + 1), [`The ledger holds ${await ledger()} refund(s), and held ${beforeWait.refunds.length} before the waiting run.`]);

    // Once answered yes, a replay of the Flow asks nothing and makes no model call.
    const replay = await run(5, { label: "5 replay after the yes", inputs: replayInputs, context: ASK_AT_START, answer: "done", pendingOn: REPLAY_ASKS_NOTHING });
    row("5 replay: it was not asked again", asks(replay.folder).length === 0, [`The replay told the program of ${asks(replay.folder).length} question(s) for a person.`]);
  }
};
