// The phone is redesigned between runs.
//
// Runs 1 and 2 are on version 1 of the phone: the first explores, the second replays. Then the phone
// becomes version 2: the message field and the send button leave the open conversation for a bar of
// their own, and both carry new words. Nothing they were known by is left, so the saved Flow cannot
// find them.
//
// What a developer expects: the next run notices, repairs the Flow with the model, still sends the
// message exactly once, and saves what it learned; the runs after that replay with no model call.

export default {
  about: "the phone is redesigned between runs: two controls move and get new words, so one run must repair and the runs after it replay",
  world: "phone",
  task: "send-note",
  async play({ stage, run, row, say }) {
    await stage.start();
    await run(1);
    await run(2);

    say("the phone becomes version 2: the message field and the send button move to a bar of their own and get new words");
    await stage.client.version(2);
    const now = await stage.client.state();
    row("on version 2", now.version === 2, [`The phone says it is version ${now.version}.`]);

    await run(3, { label: "3 on version 2", expect: { status: "achieved", path: "repaired", calls: undefined } });
    await run(4, { label: "4 after the repair" });
    await run(5, { label: "5 after the repair" });
    await run(6, { label: "6 after the repair" });
  }
};
