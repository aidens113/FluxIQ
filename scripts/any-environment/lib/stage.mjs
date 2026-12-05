// A stage: one engine and one world's client, each in a process of its own, with the controls a
// task run or a situation needs over their lives.
//
//   engine   the built `fluxiq dev` with the harness's host module, on a data folder of its own.
//            It listens on ports the system picks, and keeps them when it is started again.
//   client   the world's `client.mjs`, on a client folder of its own, over the real gateway.
//   program  `program.mjs`, one process for each run (`./task-run.mjs` starts them).
//
// The folder of a stage holds `engine-data/`, `client/`, `program-config/`, a folder for each run,
// and what the engine and the client printed (`engine.log`, `client.log`).

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { HARNESS_ROOT, useBuiltPackages } from "./built-packages.mjs";
import { LIVE_KEY_NAME } from "./live-guard.mjs";
import { spawnNode } from "./spawned.mjs";
import { worldFiles } from "./worlds.mjs";

/** How long the stage waits for a process to say it is up before it reports what the process printed. */
const STARTS_WITHIN_MS = 180_000;

/**
 * Opens a stage in `directory` for one world. `model` is `simulated` or `live`. Nothing is started
 * yet: `stage.engine.start()` and `stage.client.start()` do that, or `stage.start()` for both.
 */
export async function openStage({ world, model, directory, onModelCall, say = () => {} }) {
  const { engineBin } = await useBuiltPackages();
  const files = worldFiles(world);
  mkdirSync(directory, { recursive: true });
  const clientDirectory = path.join(directory, "client");
  const heard = { modelCall: onModelCall };
  let engineProcess;
  let clientProcess;
  let ports;
  let addresses;
  const commandLines = [];

  /** Starts one process and keeps its command line, so a search for the key can read it. */
  function started(script, args, options) {
    const spawned = spawnNode(script, args, options);
    commandLines.push(spawned.child.spawnargs.join(" "));
    return spawned;
  }

  /** The environment of a child: the harness's own, without the model key unless the child is a live engine. */
  function environmentFor(extra, { withKey = false } = {}) {
    const base = { ...process.env };
    if (!withKey) delete base[LIVE_KEY_NAME];
    return { ...base, ...extra };
  }

  const engine = {
    /** Starts the engine. On a second start it takes the data folder and the ports it had. */
    async start() {
      if (engineProcess?.running()) throw new Error("The engine is already running.");
      const args = ["dev", "--data-dir", path.join(directory, "engine-data"), "--port", String(ports?.api ?? 0), "--gateway-port", String(ports?.gateway ?? 0)];
      engineProcess = started(engineBin, args, {
        env: environmentFor({
          FLUXIQ_HOST_MODULE: path.join(HARNESS_ROOT, "host.mjs"),
          ANY_ENVIRONMENT_WORLD: world,
          ANY_ENVIRONMENT_MODEL: model,
          ANY_ENVIRONMENT_STAGE_DIR: directory,
          // Nothing of an outer FluxIQ setup reaches this engine.
          FLUXIQ_DOMAIN_ID: "",
          FLUXIQ_HOST_DOMAIN: "",
          FLUXIQ_PUBLIC_CLIENT_WS_URL: ""
        }, { withKey: model === "live" }),
        onLine: (line) => appendFileSync(path.join(directory, "engine.log"), `${line}\n`),
        onMessage: (message) => {
          if (message?.type === "model.call") heard.modelCall?.(message);
        }
      });
      const ready = await engineProcess.next("fluxiq.ready", STARTS_WITHIN_MS);
      addresses = { api: ready.apiUrl, gateway: ready.gatewayUrl };
      ports = { api: Number(new URL(ready.apiUrl).port), gateway: Number(new URL(ready.gatewayUrl).port) };
      say(`engine up (api ${ports.api}, gateway ${ports.gateway})`);
    },
    /** Asks the engine to stop by itself and waits until it has. */
    async stop() {
      const ended = await engineProcess?.stop();
      say("engine stopped");
      return ended;
    },
    /** Ends the engine at once, as a crash does. */
    async kill() {
      const ended = await engineProcess?.kill();
      say("engine killed");
      return ended;
    },
    /** Stops (or with `hard`, kills) the engine and starts it again on the same data folder and ports. */
    async restart({ hard = false } = {}) {
      await (hard ? engine.kill() : engine.stop());
      await engine.start();
      if (clientProcess?.running() && !client.away) await client.ready();
    },
    running: () => engineProcess?.running() === true,
    ask: (op, payload) => engineProcess.ask(op, payload),
    /** Where the engine listens: `{ api, gateway }`. */
    addresses: () => ({ ...addresses }),
    /** Everything the engine printed since it was last started. */
    output: () => engineProcess?.output() ?? ""
  };

  const client = {
    away: false,
    /** Starts the world's client on its folder. `away` starts it without connecting. */
    async start({ away = false } = {}) {
      if (clientProcess?.running()) throw new Error("The client is already running.");
      client.away = away;
      clientProcess = started(files.client, [], {
        env: environmentFor({ ANY_ENVIRONMENT_GATEWAY_URL: addresses.gateway, ANY_ENVIRONMENT_CLIENT_DIR: clientDirectory, ...(away ? { ANY_ENVIRONMENT_CLIENT_AWAY: "1" } : {}) }),
        onLine: (line) => appendFileSync(path.join(directory, "client.log"), `${line}\n`),
        onMessage: (message) => {
          // A person approves the code the client shows. `fluxiq dev` has no panel, so the host module does it.
          if (message?.type === "pairing") engine.ask("approve", { code: message.code }).then(() => say("client approved"), (error) => say(`the client's code could not be approved: ${error.message}`));
        }
      });
      await clientProcess.next("client.started", STARTS_WITHIN_MS);
      if (!away) await client.ready();
    },
    /** Waits until the client says it is connected and the engine holds a ready session of it. */
    async ready() {
      const until = Date.now() + STARTS_WITHIN_MS;
      for (;;) {
        const { connection } = await clientProcess.ask("status");
        const sessions = await engine.ask("sessions");
        if (connection === "connected" && sessions.some((session) => session.status === "ready")) return;
        if (Date.now() > until) throw new Error(`The client did not become ready in ${STARTS_WITHIN_MS} ms. It says it is "${connection}", and the engine holds ${JSON.stringify(sessions)}. The client said:\n${clientProcess?.output()}`);
        await delay(100);
      }
    },
    async stop() {
      return await clientProcess?.stop();
    },
    async kill() {
      return await clientProcess?.kill();
    },
    /** Ends the client and starts it again on the same folder: the same client, still approved, the world as it was. */
    async restart({ hard = false, away = false } = {}) {
      await (hard ? client.kill() : client.stop());
      await client.start({ away });
    },
    running: () => clientProcess?.running() === true,
    /** The world's truth now, for an oracle. */
    state: () => clientProcess.ask("state"),
    status: () => clientProcess.ask("status"),
    /** Closes the connection; the process and its world go on. */
    async goAway() {
      await clientProcess.ask("away");
      client.away = true;
    },
    /** Connects again and waits until the engine has it. */
    async comeBack() {
      await clientProcess.ask("back");
      client.away = false;
      await client.ready();
    },
    /** After the next act is done, close the connection before its answer leaves. */
    dropAfterNextAct: () => clientProcess.ask("drop-after-next-act"),
    /** After the next act is done, end the process before its answer leaves. */
    exitAfterNextAct: () => clientProcess.ask("exit-after-next-act"),
    /** A person uses the client: `{ eventType, ref, perform: { action, refs, params }, payload }`. The client library reports it as a recorded act. */
    person: (act) => clientProcess.ask("person", act),
    /** A person starts a recording of their acts on the client, described: the client library's `startRecording`. Answers the recording. */
    startRecording: (description) => clientProcess.ask("recording.start", { description }),
    /** A person stops the recording going: the client library's `stopRecording`. Answers the finished recording. */
    stopRecording: () => clientProcess.ask("recording.stop"),
    /** The recording going now (`recording()`), and every start and stop the client library told the client of (`onRecording`). */
    recordingsHeard: () => clientProcess.ask("recording.heard"),
    /** Changes the world to another version of itself. */
    version: (version) => clientProcess.ask("version", { version }),
    /** Every act the client performed, oldest first, read from its log. */
    acts() {
      const file = path.join(clientDirectory, "acts.jsonl");
      return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
    },
    output: () => clientProcess?.output() ?? ""
  };

  return {
    world,
    model,
    directory,
    engine,
    client,
    /** Sets who hears each model call from now on. */
    hearModelCalls(listener) {
      heard.modelCall = listener;
    },
    /** Starts a program process for one run. Its environment holds the engine's address and no key. */
    startProgram() {
      return started(path.join(HARNESS_ROOT, "program.mjs"), [], {
        env: environmentFor({ FLUXIQ_ENDPOINT: addresses.api, FLUXIQ_CONFIG_DIR: path.join(directory, "program-config") })
      });
    },
    async start() {
      await engine.start();
      await client.start();
    },
    /** The command line of every process the stage started. */
    commandLines: () => [...commandLines],
    /** Ends everything the stage started. */
    async close() {
      await clientProcess?.stop();
      await engineProcess?.stop();
    }
  };
}
