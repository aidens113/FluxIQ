// End-to-end `@fluxiq/sdk` recording lifecycle across simulated environments:
//
//   1. `@fluxiq/sdk` starts a recording on the connected client (`fluxiq.startRecording`);
//   2. the WebSocket client (`createEnvironmentClient`) hears Core start it (`onRecording`);
//   3. a person performs real acts on the client (`record(emit)` -> `client.recording_event`);
//   4. `@fluxiq/sdk` updates its name and description (`fluxiq.describeRecording`);
//   5. `@fluxiq/sdk` stops the recording (`fluxiq.stopRecording`) and the client hears it stop;
//   6. `@fluxiq/sdk` lists recordings (`fluxiq.listRecordings`) and finds the completed recording;
//   7. Run 1 passes `context.evidence.recordingIds` through `fluxiq.run`, and the model sees the
//      updated description and recorded steps without leaking client refs or hidden/typed values;
//   8. Runs 2-4 replay the built Flow with 0 model calls;
//   9. `@fluxiq/sdk` deletes the recording (`fluxiq.deleteRecordings`) and `listRecordings` is empty.

import { askProgram, requestsIn, until } from "../lib/situations/parts.mjs";
import { WRITES_TO } from "../worlds/phone/people.mjs";

const PERSON_SAID = "Hasta luego, nos vemos en la tarde";

const PLANS = {
  phone: {
    task: "send-note",
    initialDescription: "Walkthrough of opening a chat and sending a note.",
    updatedName: "Phone Note Walkthrough",
    updatedDescription: "Updated: open the conversation, type the note, and press send.",
    buildSteps(before) {
      const chat = before.chats.find((each) => each.name === WRITES_TO);
      const chatRef = `chat-${chat.serial}`;
      return {
        acts: [
          { eventType: "chat.opened", ref: chatRef, perform: { action: "tap", refs: { target: chatRef }, params: {} } },
          { eventType: "text.entered", ref: "msg-field", payload: { text: PERSON_SAID }, perform: { action: "type", refs: { target: "msg-field" }, params: { text: PERSON_SAID } } },
          { eventType: "message.sent", ref: "msg-send", perform: { action: "send", refs: { target: "msg-send" }, params: {} } }
        ],
        forbidden: [PERSON_SAID, chatRef, "msg-field", "msg-send"],
        forbiddenPattern: /zone-[a-z]+\/slot-\d+/u
      };
    }
  },
  hub: {
    task: "set-two",
    initialDescription: "Walkthrough of adjusting two home hub settings.",
    updatedName: "Hub Two Settings",
    updatedDescription: "Updated: set the hall target temperature and kitchen lamp brightness.",
    buildSteps() {
      return {
        acts: [
          { eventType: "value.set", ref: "hall.target", payload: { value: 20 }, perform: { action: "set", refs: { target: "hall.target" }, params: { value: 20 } } },
          { eventType: "value.set", ref: "kitchen.brightness", payload: { value: 50 }, perform: { action: "set", refs: { target: "kitchen.brightness" }, params: { value: 50 } } }
        ],
        forbidden: ["hall.target", "kitchen.brightness"]
      };
    }
  },
  orders: {
    task: "refund-part",
    initialDescription: "Walkthrough of working an order at the desk.",
    updatedName: "Order Desk Walkthrough",
    updatedDescription: "Updated: print a till receipt and issue a partial refund on an order.",
    buildSteps() {
      return {
        acts: [
          { eventType: "order.receipt", ref: "ozk1070", perform: { action: "receipt", refs: { target: "ozk1070" }, params: {} } },
          { eventType: "order.refunded", ref: "ozk1070", payload: { amount: 5 }, perform: { action: "refund", refs: { target: "ozk1070" }, params: { amount: 5 } } }
        ],
        forbidden: ["ozk1070"]
      };
    }
  },
  records: {
    task: "pause-one",
    initialDescription: "Walkthrough of filtering and pausing a record in the ledger.",
    updatedName: "Records Pause Walkthrough",
    updatedDescription: "Updated: narrow the records list, clear the filter, and pause a row.",
    buildSteps() {
      return {
        acts: [
          { eventType: "field.typed", ref: "ctl-find", payload: { text: "Harlow" }, perform: { action: "type", refs: { target: "ctl-find" }, params: { text: "Harlow" } } },
          { eventType: "field.typed", ref: "ctl-find", payload: { text: "" }, perform: { action: "type", refs: { target: "ctl-find" }, params: { text: "" } } },
          { eventType: "row.paused", ref: "row-1", payload: { paused: true }, perform: { action: "pause", refs: { target: "row-1" }, params: { paused: true } } }
        ],
        forbidden: ["ctl-find", "row-1"]
      };
    }
  },
  field: {
    task: "park-stage",
    initialDescription: "Walkthrough of paging older readings and setting a correction.",
    updatedName: "Field Instrument Walkthrough",
    updatedDescription: "Updated: load older readings in the log and apply a reading correction.",
    buildSteps() {
      return {
        acts: [
          { eventType: "log.more", ref: "cqx1", perform: { action: "more", refs: { target: "cqx1" }, params: {} } },
          { eventType: "reading.corrected", ref: "rqx30", payload: { offset: 0.01 }, perform: { action: "correct", refs: { target: "rqx30" }, params: { offset: 0.01 } } }
        ],
        forbidden: ["cqx1", "rqx30"]
      };
    }
  }
};

export default {
  about: "tests the full @fluxiq/sdk recording lifecycle (start, person acts, describe, stop, list, evidence run, 0-call replays, delete) on a simulated environment",
  world: "phone",
  task: "send-note",
  async play({ stage, run, row, say }) {
    const plan = PLANS[stage.world];
    if (!plan) throw new Error(`sdk-recording has no plan for world "${stage.world}". Supported: ${Object.keys(PLANS).join(", ")}.`);

    await stage.start();
    const before = await stage.client.state();
    const { acts, forbidden, forbiddenPattern } = plan.buildSteps(before);
    const clientId = `${stage.world}-client`;

    // 1. Start recording via `@fluxiq/sdk` over HTTP.
    const started = await safeAsk(stage, "startRecording", { description: plan.initialDescription, clientId, domainId: stage.world });
    const id = started.value?.recordingId;
    say(`SDK started recording ${id ?? `nothing (${started.error})`}`);
    row("SDK startRecording starts a recording on the connected client", typeof id === "string" && started.value.status === "recording" && started.value.description === plan.initialDescription, [
      started.error ? `startRecording failed: ${started.error}` : `startRecording returned ${JSON.stringify(started.value)}`
    ]);

    // 2. Confirm the WebSocket client received Core's start notification.
    let heardStart = false;
    let startWaitError;
    if (id !== undefined) {
      try {
        await until("client to hear recording start", async () => (await stage.client.recordingsHeard()).now?.recordingId === id, 5_000);
        heardStart = true;
      } catch (error) {
        startWaitError = firstLine(error instanceof Error ? error.message : String(error));
      }
    }
    row("the client library heard Core start the SDK-initiated recording", heardStart, [
      startWaitError ?? `recordingsHeard=${JSON.stringify(await stage.client.recordingsHeard())}`
    ]);

    // 3. Person performs acts on the client while recording is active.
    const reported = [];
    let personError;
    if (heardStart) {
      try {
        for (const act of acts) {
          await stage.client.person(act);
          reported.push(act.eventType);
        }
      } catch (error) {
        personError = firstLine(error instanceof Error ? error.message : String(error));
      }
    }
    row(`all ${acts.length} person acts recorded through client.record(emit)`, reported.length === acts.length && personError === undefined, [
      `reported=[${reported.join(", ")}]${personError ? `; error=${personError}` : ""}`
    ]);

    // 4. Describe/rename the recording via `@fluxiq/sdk`.
    const described = id === undefined
      ? { error: "no recording id" }
      : await safeAsk(stage, "describeRecording", { recordingId: id, name: plan.updatedName, description: plan.updatedDescription });
    row("SDK describeRecording updates name and description", described.value?.recordingId === id && described.value?.name === plan.updatedName && described.value?.description === plan.updatedDescription, [
      described.error ? `describeRecording failed: ${described.error}` : `describeRecording returned ${JSON.stringify(described.value)}`
    ]);

    // 5. Stop the recording via `@fluxiq/sdk`, and confirm client heard stop.
    const stopped = id === undefined
      ? { error: "no recording id" }
      : await safeAsk(stage, "stopRecording", { recordingId: id });
    let heardStop = false;
    let stopWaitError;
    if (id !== undefined && !stopped.error) {
      try {
        await until("client to hear recording stop", async () => {
          const heard = await stage.client.recordingsHeard();
          return heard.now === null && heard.heard.length >= 2 && heard.heard.at(-1) === null;
        }, 5_000);
        heardStop = true;
      } catch (error) {
        stopWaitError = firstLine(error instanceof Error ? error.message : String(error));
      }
    }
    row("SDK stopRecording completes the recording and notifies the client", stopped.value?.recordingId === id && stopped.value?.status === "completed" && heardStop, [
      stopped.error ? `stopRecording failed: ${stopped.error}` : `stopRecording returned ${JSON.stringify(stopped.value)}${stopWaitError ? `; ${stopWaitError}` : ""}`
    ]);

    // 6. List recordings via `@fluxiq/sdk`.
    const listed = await safeAsk(stage, "listRecordings", { limit: 20, offset: 0 });
    const found = listed.value?.recordings?.find((each) => each.recordingId === id);
    row("SDK listRecordings returns the completed recording with updated metadata", found !== undefined && found.status === "completed" && found.name === plan.updatedName && found.description === plan.updatedDescription && found.eventCount >= acts.length, [
      listed.error ? `listRecordings failed: ${listed.error}` : `found=${JSON.stringify(found)}; total=${listed.value?.total}`
    ]);

    // 7. Run 1 uses the recording as evidence through `fluxiq.run`, and model sees description + steps with zero leaks.
    const context = id === undefined ? undefined : { evidence: { recordingIds: [id] } };
    const first = await run(1, { label: "1 (SDK recording as evidence)", ...(context ? { context } : {}) });
    const requests = requestsIn(first.folder);
    const shown = id === undefined ? [] : requests.flatMap(({ n, request }) => {
      const recording = (request.context?.supplementaryRecordings ?? []).find((each) => each?.recordingId === id);
      return recording === undefined ? [] : [{ n, recording }];
    });
    const stepsShown = shown.filter(({ recording }) => recording.description === plan.updatedDescription && (recording.steps?.length ?? 0) === acts.length && recording.withheldSteps === 0);
    const leaked = shown.flatMap(({ n, recording }) => {
      const text = JSON.stringify(recording.steps ?? []);
      const hits = forbidden.filter((token) => text.includes(token));
      if (forbiddenPattern?.test(text)) hits.push(`pattern:${forbiddenPattern}`);
      return hits.map((hit) => `Request ${n} leaked ${hit}`);
    });
    row("run 1 shows the model the SDK recording description and steps without leaks", context !== undefined && first.status === "achieved" && stepsShown.length > 0 && leaked.length === 0, [
      context === undefined ? "no recording id" : `status=${first.status}, shown=${shown.length}/${requests.length}, stepsMatched=${stepsShown.length}`,
      ...(shown[0] ? [`model saw: ${JSON.stringify({ description: shown[0].recording.description, steps: shown[0].recording.steps, withheldSteps: shown[0].recording.withheldSteps })}`] : []),
      ...leaked
    ]);

    // 8. Runs 2-4 replay the built Flow with 0 model calls.
    await run(2);
    await run(3);
    await run(4);

    // 9. Delete the recording via `@fluxiq/sdk` and confirm listRecordings no longer returns it.
    const deleted = id === undefined
      ? { error: "no recording id" }
      : await safeAsk(stage, "deleteRecordings", { recordingIds: [id] });
    const afterDelete = await safeAsk(stage, "listRecordings", { limit: 20, offset: 0 });
    const stillThere = afterDelete.value?.recordings?.some((each) => each.recordingId === id);
    row("SDK deleteRecordings removes the recording from listRecordings", deleted.value?.deletedRecordingIds?.includes(id) === true && stillThere === false, [
      deleted.error ? `deleteRecordings failed: ${deleted.error}` : `deleted=${JSON.stringify(deleted.value)}; remaining=${afterDelete.value?.total}`
    ]);
  }
};

async function safeAsk(stage, op, payload) {
  try {
    return { value: await askProgram(stage, op, payload) };
  } catch (error) {
    return { error: firstLine(error instanceof Error ? error.message : String(error)) };
  }
}

function firstLine(text) {
  return String(text).split("\n")[0];
}
