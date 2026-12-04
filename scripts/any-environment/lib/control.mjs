// The process's side of the channel the harness opened to it (`./spawned.mjs`): it answers the
// harness's questions and tells it things. A process started by hand has no channel; then nothing
// is told and nothing is asked, and it runs as it would for anyone.

/** Sends the harness one message, when there is a harness. */
export function tell(type, payload = {}) {
  if (process.connected) process.send({ type, ...payload });
}

/**
 * Answers each question the harness asks with the handler of its `op`. A handler may be async, and
 * a throw is answered as the failure it is. `onClosed` runs when the harness goes away, so a process
 * never outlives the harness that started it.
 */
export function answerControl(handlers, onClosed) {
  process.on("message", (message) => {
    if (message?.type !== "ask") return;
    const answer = (fields) => {
      if (process.connected) process.send({ type: "answer", id: message.id, ...fields });
    };
    const handler = handlers[message.op];
    if (!handler) {
      answer({ ok: false, error: `This process does not know how to "${message.op}".` });
      return;
    }
    Promise.resolve()
      .then(() => handler(message))
      .then((value) => answer({ ok: true, value: value ?? null }), (error) => answer({ ok: false, error: error instanceof Error ? error.stack ?? error.message : String(error) }));
  });
  if (onClosed) process.on("disconnect", onClosed);
}
