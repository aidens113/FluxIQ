// A person does a task on the client while it is recorded, and a FluxNode then takes that recording
// as evidence.
//
// What a developer expects, using only what an outside developer has: the client library
// (`createEnvironmentClient` with the environment's `recording` and the client's `record(emit)`),
// the `fluxiq dev` command, `@fluxiq/sdk` and the documented HTTP.
//
//   1. the person's client starts a recording, and the person sends a message in the conversation
//      (their acts reach FluxIQ as recorded acts);
//   2. the recording is finished and described;
//   3. a FluxNode run takes it as evidence (`context.evidence.recordingIds`) and builds a Flow from it;
//   4. later runs replay that Flow with other inputs and no model call.
//
// Step 1's acts are made here through the client library's own `record(emit)`. The rest of what it
// needs is looked for in the public pieces and reported when it is not there, as a row of its own
// that waits on the defect that names it (`R/t1140-defects.md`). Nothing is done through the
// engine's internals to make up for a missing piece. The four runs that follow are the ordinary
// runs of `send-note`: they are not built from the recording, and their rows say so.

import { WRITES_TO } from "../worlds/phone/people.mjs";
import environment from "../worlds/phone/environment.mjs";

const PERSON_SAID = "Hasta luego, nos vemos en la tarde";

const NO_START = {
  task: "defect WE-1",
  why: "The client library has no way to start or stop a recording, and does not hear the server's start and stop of one."
};
const NO_EVIDENCE = {
  task: "defect WE-2",
  why: "Nothing in @fluxiq/sdk or the documented HTTP finishes or describes a recording, or says its id, which context.evidence.recordingIds needs."
};

export default {
  about: "a person does the send-note task on the client while it is recorded, and a FluxNode run then takes the recording as evidence and replays with no model call",
  world: "phone",
  task: "send-note",
  async play({ stage, run, row, say }) {
    await stage.start();

    // 1. The person uses the phone. Each act is done on the phone and reported by the client library's record(emit).
    const before = await stage.client.state();
    const chat = before.chats.find((each) => each.name === WRITES_TO);
    let reported = [];
    let why;
    try {
      await stage.client.person({ eventType: "chat.opened", ref: `chat-${chat.serial}`, perform: { action: "tap", refs: { target: `chat-${chat.serial}` }, params: {} } });
      reported.push("chat.opened");
      await stage.client.person({ eventType: "text.entered", ref: "msg-field", payload: { text: PERSON_SAID }, perform: { action: "type", refs: { target: "msg-field" }, params: { text: PERSON_SAID } } });
      reported.push("text.entered");
      await stage.client.person({ eventType: "message.sent", ref: "msg-send", perform: { action: "send", refs: { target: "msg-send" }, params: {} } });
      reported.push("message.sent");
    } catch (error) {
      why = error instanceof Error ? error.message : String(error);
    }
    const after = await stage.client.state();
    const sent = after.chats.find((each) => each.name === WRITES_TO)?.messages.at(-1);
    row("the person's acts reach the client library as recorded acts", reported.length === 3 && sent?.text === PERSON_SAID, [`The client reported [${reported.join(", ")}]${why ? ` and then failed: ${why}` : ""}; the last message of the conversation is ${JSON.stringify(sent)}.`]);

    // 1. A recording is started and stopped by the client.
    const { createEnvironmentClient } = await import("@fluxiq/client-gateway-websocket");
    const library = createEnvironmentClient(environment, { connection: { url: "ws://127.0.0.1:9" }, clientId: `${environment.id}-recording-probe`, capture: () => ({ settled: true, nodes: [] }), perform: () => ({}) });
    const members = Object.keys(library).sort();
    say(`the client library's client has: ${members.join(", ")}`);
    const starts = members.filter((member) => /record/iu.test(member));
    row("the client starts and stops a recording through the client library", starts.length >= 2, [`The client the library gives has only ${members.join(", ")}: nothing starts or stops a recording, and the library hears neither server.start_recording nor server.stop_recording.`], NO_START);

    // 2 and 3. The recording is finished and described, and a run names it as evidence.
    const sdk = await import("@fluxiq/sdk");
    // The methods of a connected FluxIQ are on its class and the one it extends.
    const methodNames = new Set();
    for (let prototype = sdk.FluxIQ.prototype; prototype && prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype)) {
      for (const name of Object.getOwnPropertyNames(prototype)) if (name !== "constructor") methodNames.add(name);
    }
    const methods = [...methodNames].sort();
    const about = methods.filter((name) => /record|evidence/iu.test(name));
    say(`@fluxiq/sdk's FluxIQ has: ${methods.join(", ")}`);
    row("the SDK finishes and describes a recording and gives its id", about.length > 0, [`FluxIQ has ${methods.join(", ")}; none of them has to do with a recording. A run's context can name recordings (context.evidence.recordingIds) but nothing the SDK or the documented HTTP offers makes one.`], NO_EVIDENCE);
    row("run 1 takes the person's recording as evidence", false, ["There is no recording to name: the two rows above."], NO_EVIDENCE);

    // 4. The runs that follow are the task's own. Run 1 explores, runs 2 to 4 replay with no call.
    await run(1, { label: "1 (not from the recording)" });
    await run(2);
    await run(3);
    await run(4);
  }
};
