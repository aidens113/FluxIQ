// The engine is started again between runs.
//
// What a developer expects: the Flow a run learned is in the engine's data folder, so after the
// engine stops and starts again on that folder the next run replays it with no model call, and the
// client, which never stopped, is connected again without a new approval. It must hold when the
// engine is asked to stop and when it is ended at once, as a crash or a pulled plug ends it.

export default {
  about: "the engine is stopped and started again between runs, then ended at once and started again",
  world: "hub",
  task: "set-two",
  async play({ stage, run, row, say }) {
    await stage.start();
    await run(1);

    say("stopping the engine and starting it again on the same data folder and ports");
    const before = stage.engine.addresses();
    await stage.engine.restart();
    row("same-address", JSON.stringify(stage.engine.addresses()) === JSON.stringify(before), [`The engine came back at ${JSON.stringify(stage.engine.addresses())}, not at ${JSON.stringify(before)}.`]);
    await run(2, { label: "2 after a stop" });

    say("ending the engine at once and starting it again");
    await stage.engine.restart({ hard: true });
    await run(3, { label: "3 after a kill" });
  }
};
