// What every world's client is made of, so a world writes only its truth.
//
// A world's `client.mjs` is its own process. It calls `runWorldClient(environment, makeWorld)`,
// and this file does the rest with `createEnvironmentClient` from the built
// `@fluxiq/client-gateway-websocket`, over the real gateway:
//
// - It keeps what must outlive the process in the client's folder (`ANY_ENVIRONMENT_CLIENT_DIR`):
//   the token a person's approval gave it, the client library's own records of commands, and the
//   world's truth as the world saves it. A client started again on the same folder is the same
//   client, still approved, with the world as it was.
// - It appends every act it performed to `acts.jsonl` in that folder, one JSON object per line,
//   before the act's answer leaves. An oracle reads this log and the world's state, never what a
//   model said it did.
// - It answers the harness: a snapshot of the world's state, go away, come back, close the
//   connection after the next act, end the process after the next act, change version, and a
//   person's use of the client: their acts, and starting and stopping a recording of them with the
//   client library's own `startRecording` and `stopRecording`.
//
// `makeWorld({ saved, version, changed })` returns the world:
//
//   capture()                       the view now: `{ settled, nodes, context? }`
//   perform(action, refs, params)   does one act on the truth; answers the client library's outcome
//                                   (`{ status?, view?, data?, message?, error? }`) and may add `facts`,
//                                   any JSON the oracle should find in the act log. A throw is a failed act.
//   state()                         the truth as JSON, for the oracle
//   save()                          the truth as JSON, to start again from (optional; `state()` when absent)
//   setVersion(version)             the world changes to another version of itself (optional)
//
// `saved` is what `save()` last answered, absent on a first start. `changed()` tells this file the
// truth changed by itself, so a new view is sent.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { answerControl, tell } from "./control.mjs";

/** Runs one world's client until the harness goes away. */
export async function runWorldClient(environment, makeWorld) {
  const directory = required("ANY_ENVIRONMENT_CLIENT_DIR");
  const url = required("ANY_ENVIRONMENT_GATEWAY_URL");
  mkdirSync(directory, { recursive: true });
  const truthFile = path.join(directory, "truth.json");
  const actsFile = path.join(directory, "acts.jsonl");
  const kept = readJson(truthFile);
  let afterNextAct;
  let connected = false;
  /** The client library's `emit` for a person's own acts, once the client has started. */
  let emitPersonAct;
  /** Every recording start and stop the client library told this client of (`onRecording`), oldest first: the recording, or null once one stopped. */
  const recordingsHeard = [];
  let version = kept?.version ?? 1;
  let acts = existsSync(actsFile) ? readFileSync(actsFile, "utf8").split("\n").filter(Boolean).length : 0;

  const world = makeWorld({
    saved: kept?.truth,
    version,
    changed: () => {
      keep();
      if (connected) client.refresh().catch((error) => console.error(`The changed view could not be sent: ${error.message}`));
    }
  });

  /** Writes the truth to the client's folder, so a client started again goes on from it. */
  function keep() {
    writeJson(truthFile, { version, truth: (world.save ?? world.state)() });
  }

  const client = createEnvironmentClient(environment, {
    connection: { url },
    clientId: process.env.ANY_ENVIRONMENT_CLIENT_ID ?? `${environment.id}-client`,
    name: `${environment.title} (any-environment harness)`,
    tokenStorage: fileToken(path.join(directory, "token.json")),
    storage: fileArea(path.join(directory, "commands.json")),
    capture: () => world.capture(),
    perform: async (action, refs, params) => {
      const entry = { n: acts + 1, at: Date.now(), action, refs, params };
      let outcome;
      try {
        const { facts, ...answered } = (await world.perform(action, refs, params)) ?? {};
        outcome = facts === undefined ? answered : { ...answered, facts };
        Object.assign(entry, { status: answered.status ?? "succeeded", ...(answered.error === undefined ? {} : { error: answered.error }), ...(facts === undefined ? {} : { facts }) });
      } catch (error) {
        Object.assign(entry, { status: "failed", error: error instanceof Error ? error.message : String(error) });
        logAct(entry);
        throw error;
      }
      logAct(entry);
      await actDone();
      return outcome;
    },
    record: (emit) => {
      emitPersonAct = emit;
      return () => {
        emitPersonAct = undefined;
      };
    },
    onRecording: (recording) => {
      recordingsHeard.push(recording ?? null);
      console.log(recording ? `recording ${recording.recordingId} started` : "the recording stopped");
    },
    onPairing: (code, reason) => {
      console.log(`Waiting for approval. Code: ${code} (${reason})`);
      tell("pairing", { code });
    },
    onError: (message) => console.error(`Client error: ${message}`)
  });

  function logAct(entry) {
    acts = entry.n;
    appendFileSync(actsFile, `${JSON.stringify(entry)}\n`);
    keep();
    console.log(`act ${entry.n}: ${entry.action} ${JSON.stringify({ ...entry.refs, ...entry.params })} -> ${entry.status}`);
  }

  /** What the harness asked to happen once the next act is done: nothing, the connection closed, or the process ended. */
  async function actDone() {
    const then = afterNextAct;
    afterNextAct = undefined;
    if (then === "exit") {
      console.log("Ending the process after the act, before its answer leaves.");
      process.exit(0);
    }
    if (then === "drop") {
      console.log("Closing the connection after the act, before its answer leaves.");
      connected = false;
      await client.stop();
    }
  }

  answerControl({
    state: () => world.state(),
    status: () => ({ connection: client.state(), acts, version }),
    away: async () => {
      connected = false;
      await client.stop();
    },
    back: async () => {
      await client.start();
      connected = true;
    },
    "drop-after-next-act": () => {
      afterNextAct = "drop";
    },
    "exit-after-next-act": () => {
      afterNextAct = "exit";
    },
    // A person uses the client: the act is done on the truth, kept in `person.jsonl` (it is no act of FluxIQ's), and reported as the library reports it.
    person: async (message) => {
      if (!emitPersonAct) throw new Error("The client library gave no emit function: the client has not started.");
      const found = [];
      const walk = (nodes) => {
        for (const node of nodes) {
          found.push(node);
          walk(node.children ?? []);
        }
      };
      walk((await world.capture()).nodes);
      const node = message.ref === undefined ? undefined : found.find((each) => each.ref === message.ref);
      if (message.ref !== undefined && !node) throw new Error(`The client's view has no node ${message.ref}.`);
      if (message.perform) await world.perform(message.perform.action, message.perform.refs ?? {}, message.perform.params ?? {});
      appendFileSync(path.join(directory, "person.jsonl"), `${JSON.stringify({ at: Date.now(), eventType: message.eventType, ref: message.ref, perform: message.perform })}
`);
      keep();
      await emitPersonAct({ eventType: message.eventType, payload: { ...message.payload, ...(node ? { node } : {}) } });
    },
    // A person starts and stops a recording of their acts on the client, through the client library.
    "recording.start": async ({ description }) => await client.startRecording(description),
    "recording.stop": async () => await client.stopRecording(),
    "recording.heard": () => ({ now: client.recording() ?? null, heard: recordingsHeard }),
    version: async (message) => {
      if (!world.setVersion) throw new Error(`The ${environment.id} world has one version only.`);
      version = message.version;
      world.setVersion(version);
      keep();
      if (connected) await client.refresh();
    }
  }, () => process.exit(0));

  keep();
  if (process.env.ANY_ENVIRONMENT_CLIENT_AWAY !== "1") {
    await client.start();
    connected = true;
  }
  tell("client.started", { away: !connected });
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. The harness starts a world's client; see scripts/any-environment/README.md.`);
  return value;
}

function readJson(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** The approval's token, kept in a file so a client started again is still approved. */
function fileToken(file) {
  return {
    read: () => readJson(file)?.token,
    write: (token) => writeJson(file, { token }),
    clear: () => writeJson(file, {})
  };
}

/** The storage area the client library keeps its records of commands in, as a file that outlives the process. */
function fileArea(file) {
  const items = new Map(Object.entries(readJson(file) ?? {}));
  const write = () => writeJson(file, Object.fromEntries(items));
  return {
    get: async () => Object.fromEntries(items),
    set: async (values) => {
      for (const [key, value] of Object.entries(values)) items.set(key, structuredClone(value));
      write();
    },
    remove: async (key) => {
      items.delete(key);
      write();
    }
  };
}
