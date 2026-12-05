// A person does a task on the client while it is recorded, and a FluxNode then takes that recording
// as evidence.
//
// What a developer expects, using only what an outside developer has: the client library
// (`createEnvironmentClient` with the environment's `recording`, the client's `record(emit)`, and the
// client's `startRecording`, `stopRecording` and `onRecording`), the `fluxiq dev` command and
// `@fluxiq/sdk`:
//
//   1. with no recording going, a person's act is refused by the client library, and nothing leaves;
//   2. the person's client starts a recording, described, and Core starts it;
//   3. the person sends a message in the conversation, and their acts reach FluxIQ as recorded acts;
//   4. the client stops the recording, and Core says once it is finished; the client heard Core start
//      and stop it, and has its id;
//   5. a FluxNode run takes it as evidence (`context.evidence.recordingIds`, through `fluxiq.run`), and
//      the model is shown the recording beside the task, its description and the person's steps, each
//      as the environment shows the model its nodes; that run builds a Flow;
//   6. later runs replay that Flow with other inputs and no model call.
//
// The person's acts are made through the client library's own `record(emit)`, and the recording is
// started and stopped through its own `startRecording` and `stopRecording`. Nothing is done through
// the engine's internals.

import { requestsIn } from "../lib/situations/parts.mjs";
import { WRITES_TO } from "../worlds/phone/people.mjs";

const PERSON_SAID = "Hasta luego, nos vemos en la tarde";
const DESCRIPTION = "How a message is written and sent in a conversation.";

export default {
  about: "a person does the send-note task on the client while it is recorded, and a FluxNode run then takes the recording as evidence and replays with no model call",
  world: "phone",
  task: "send-note",
  async play({ stage, run, row, say }) {
    await stage.start();
    const before = await stage.client.state();
    const chat = before.chats.find((each) => each.name === WRITES_TO);
    const chatRef = `chat-${chat.serial}`;

    // 1. No recording is going: the client library refuses the person's act, and the world is not touched.
    const notRecording = await stage.client.person({ eventType: "chat.opened", ref: chatRef }).then(() => undefined, (error) => (error instanceof Error ? error.message : String(error)));
    row("with no recording going, the client library refuses a person's act in plain words", notRecording?.includes("environment_client.not_recording") === true && notRecording.includes("No recording is going"), [notRecording === undefined ? "The act was taken with no recording going." : `The client library said: ${firstLine(notRecording)}`]);

    // 2. The person starts a recording on the client.
    const started = await stage.client.startRecording(DESCRIPTION).then((recording) => ({ recording }), (error) => ({ error: firstLine(error instanceof Error ? error.message : String(error)) }));
    say(`the client started recording ${started.recording?.recordingId ?? `nothing (${started.error})`}`);
    row("the client starts a recording through the client library", typeof started.recording?.recordingId === "string" && started.recording.description === DESCRIPTION, [started.error ? `startRecording failed: ${started.error}` : `startRecording answered ${JSON.stringify(started.recording)}.`]);

    // 3. The person uses the phone. Each act is done on the phone and reported by the client library's record(emit).
    const reported = [];
    let why;
    try {
      await stage.client.person({ eventType: "chat.opened", ref: chatRef, perform: { action: "tap", refs: { target: chatRef }, params: {} } });
      reported.push("chat.opened");
      await stage.client.person({ eventType: "text.entered", ref: "msg-field", payload: { text: PERSON_SAID }, perform: { action: "type", refs: { target: "msg-field" }, params: { text: PERSON_SAID } } });
      reported.push("text.entered");
      await stage.client.person({ eventType: "message.sent", ref: "msg-send", perform: { action: "send", refs: { target: "msg-send" }, params: {} } });
      reported.push("message.sent");
    } catch (error) {
      why = firstLine(error instanceof Error ? error.message : String(error));
    }
    const after = await stage.client.state();
    const sent = after.chats.find((each) => each.name === WRITES_TO)?.messages.at(-1);
    row("the person's acts reach the client library as recorded acts", reported.length === 3 && sent?.text === PERSON_SAID, [`The client reported [${reported.join(", ")}]${why ? ` and then failed: ${why}` : ""}; the last message of the conversation is ${JSON.stringify(sent)}.`]);

    // 4. The person stops the recording; the client hears Core finish it.
    const finished = started.recording === undefined
      ? { error: "no recording was started" }
      : await stage.client.stopRecording().then((recording) => ({ recording }), (error) => ({ error: firstLine(error instanceof Error ? error.message : String(error)) }));
    row("the client stops the recording, and Core says once it is finished, with its id and description", finished.recording?.recordingId === started.recording?.recordingId && finished.recording?.description === DESCRIPTION, [finished.error ? `stopRecording failed: ${finished.error}` : `stopRecording answered ${JSON.stringify(finished.recording)}.`]);
    const heard = await stage.client.recordingsHeard();
    const id = finished.recording?.recordingId;
    row("the client library heard Core start and then stop the recording", id !== undefined && heard.now === null && heard.heard.length === 2 && heard.heard[0]?.recordingId === id && heard.heard[1] === null, [`onRecording heard ${JSON.stringify(heard.heard)}; recording() is now ${JSON.stringify(heard.now)}.`]);

    // 5. Run 1 names the recording as evidence through @fluxiq/sdk.
    const context = id === undefined ? undefined : { evidence: { recordingIds: [id] } };
    const first = await run(1, { label: "1 (the person's recording as evidence)", ...(context ? { context } : {}) });
    const requests = requestsIn(first.folder);
    const shown = id === undefined ? [] : requests.flatMap(({ n, request }) => {
      const recording = (request.context?.supplementaryRecordings ?? []).find((each) => each?.recordingId === id);
      return recording === undefined ? [] : [{ n, recording }];
    });
    // The model reads the person's steps, not only the description: each act's node as the phone shows it to the model,
    // and never what the person typed, a ref the client knows a node by, or an attribute the phone never shows.
    const stepsShown = shown.filter(({ recording }) => recording.description === DESCRIPTION && personsStepsRead(recording, chat));
    const leaked = shown.flatMap(({ n, recording }) => leaksOf(recording, chat).map((what) => `Request ${n} showed ${what}.`));
    row("run 1 takes the person's recording as evidence, and the model is shown its steps, not only its description", context !== undefined && first.status === "achieved" && stepsShown.length > 0 && leaked.length === 0, [
      context === undefined ? "There was no finished recording to name." : `Run 1 ended "${first.status}" (${first.path ?? "no path"}); ${shown.length} of its ${requests.length} model request(s) showed the recording, ${stepsShown.length} with its description and the person's three steps.`,
      ...(shown[0] === undefined ? [] : [`The model was shown: ${JSON.stringify({ description: shown[0].recording.description, steps: shown[0].recording.steps, withheldSteps: shown[0].recording.withheldSteps })}`]),
      ...leaked
    ]);

    // 6. The runs that follow replay the Flow run 1 built, with other inputs and no model call.
    await run(2);
    await run(3);
    await run(4);
  }
};

/**
 * The person's three steps as the model reads them, none withheld: the conversation they opened, by the name the phone
 * shows the model; the message field, marked as taking a value; and the button they sent with.
 */
function personsStepsRead(recording, chat) {
  const steps = recording.steps ?? [];
  const labelled = (step) => typeof step?.label === "string" && step.label.trim() !== "";
  return recording.withheldSteps === 0 && steps.length === 3
    && steps[0].kind === "opened" && labelled(steps[0]) && steps[0].label.includes(chat.name) && steps[0].valueEntered === undefined
    && steps[1].kind === "entered" && labelled(steps[1]) && steps[1].valueEntered === true
    && steps[2].kind === "sent" && labelled(steps[2]) && steps[2].valueEntered === undefined;
}

/** What the model must never be shown of the recording: the text the person typed, a ref the client knows a node by, or where a control sits (`seat`, which the phone never shows). */
function leaksOf(recording, chat) {
  const text = JSON.stringify(recording.steps ?? []);
  return [
    ...(text.includes(PERSON_SAID) ? ["the text the person typed"] : []),
    ...[`chat-${chat.serial}`, "msg-field", "msg-send"].filter((ref) => text.includes(ref)).map((ref) => `the client's ref ${ref}`),
    ...(/zone-[a-z]+\/slot-\d+/u.test(text) ? ["where a control sits, which the phone never shows the model"] : [])
  ];
}

function firstLine(text) {
  return String(text).split("\n")[0];
}
