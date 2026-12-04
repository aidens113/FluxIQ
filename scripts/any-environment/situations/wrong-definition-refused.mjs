// A wrong environment definition is refused before anything runs, in words that say what to mend.
//
// Each case is a file a developer might write, tried two ways:
//
//   dev     `fluxiq dev` with the file as its host module: the engine must end before it is ready
//   client  `createEnvironmentClient` given the file's definition: it must refuse before it connects
//
// What a developer expects of each refusal: it comes before anything runs, it names the part that is
// wrong, it is not a crash of Core's own code (no `TypeError`, no "cannot read"), and it says what to
// do. A case whose definition is fine to `defineEnvironment` but cannot work (a runtime no FluxNode
// can name) is refused too.
//
// Nothing here uses the stage's engine or client: the cases start their own short processes.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { useBuiltPackages } from "../lib/built-packages.mjs";
import { spawnNode } from "../lib/spawned.mjs";

/** An engine has this long to refuse a definition before it is taken to have accepted it. */
const ENGINE_REFUSES_WITHIN_MS = 60_000;
/** A client that has not refused by now has gone on to connect. */
const CLIENT_REFUSES_WITHIN_MS = 5_000;

/** What would show a refusal is a crash of Core's own code and not a message for the developer. */
const CRASH = /TypeError|ReferenceError|Cannot read|cannot destructure|is not iterable|is not a function|undefined is not|of undefined/iu;
/** What says there is something to do. */
const SAYS_WHAT_TO_DO = /must|should|give|add |use |declare|set |needs|expects|export|name |name the|write|define|is empty|is not|never/iu;

const FIXED = {
  id: '"kiosk"',
  runtime: '"kiosk"',
  title: '"Ticket kiosk"',
  attributes: '{ name: { weight: 10, showToModel: true } }',
  identity: '{ idFrom: ["name"] }',
  actions: '{ press: { description: "Press a button.", params: z.object({ target: environmentNodeId() }), lasting: "change" } }',
  guidance: '{ instructions: "You are using a ticket kiosk." }'
};

/** A definition file's text: the fixed parts, with the named parts replaced (`undefined` leaves one out). */
function definition(changes = {}) {
  const parts = { ...FIXED, ...changes };
  const members = Object.entries(parts).filter(([, value]) => value !== undefined).map(([key, value]) => `  ${key}: ${value}`).join(",\n");
  return `import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";\n\nexport default defineEnvironment({\n${members}\n});\n`;
}

/** A file whose default export is a plain object, as a developer might write one without `defineEnvironment`. */
function plain(members) {
  return `export default ${members};\n`;
}

/** A row of a case waits on the confirmed defect it shows (`reports/t1140-defects.md`). */
const waiting = (label) => (label === undefined ? undefined : { task: `defect ${label}`, why: "Confirmed in reports/t1140-defects.md." });

/** `mentions`: one of these words must be in the refusal, case aside. */
const CASES = [
  { name: "no-attributes", mentions: ["attributes"], source: definition({ attributes: undefined }), finding: "R1", pending: { dev: "WF-6", client: "WF-6" } },
  { name: "no-identity", mentions: ["identity"], source: definition({ identity: undefined }), finding: "R1", pending: { dev: "WF-6", client: "WF-6" } },
  { name: "no-actions", mentions: ["actions"], source: definition({ actions: undefined }), finding: "R1", pending: { dev: "WF-6", client: "WF-6" } },
  { name: "identity-from-unknown-attribute", mentions: ["address"], source: definition({ identity: '{ idFrom: ["address"] }' }) },
  { name: "action-name-with-spaces", mentions: ["Press a button", "Press"], source: definition({ actions: '{ "Press a button": { description: "Press.", params: z.object({ target: environmentNodeId() }) } }' }) },
  { name: "unknown-lasting-class", mentions: ["forever", "lasting"], source: definition({ actions: '{ press: { description: "Press.", params: z.object({ target: environmentNodeId() }), lasting: "forever" } }' }) },
  { name: "params-not-a-schema", mentions: ["params"], source: definition({ actions: '{ press: { description: "Press.", params: "target" } }' }) },
  { name: "negative-weight", mentions: ["weight"], source: definition({ attributes: '{ name: { weight: -5, showToModel: true } }' }) },
  { name: "empty-guidance", mentions: ["guidance"], source: definition({ guidance: '{ instructions: "" }' }) },
  { name: "id-in-capitals", mentions: ["id"], source: definition({ id: '"Kiosk"' }) },
  { name: "runtime-no-flux-node-can-name", mentions: ["runtime"], source: definition({ runtime: '"ticket_kiosk"' }), finding: "R2", pending: { dev: "WF-7", client: "WF-7" } },
  { name: "no-title-in-a-plain-object", mentions: ["title", "defineEnvironment", "environment"], source: plain('{ id: "kiosk", runtime: "kiosk" }'), finding: "R4", pending: { client: "WF-8" } },
  { name: "plain-object-for-the-client", mentions: ["defineEnvironment", "actions", "attributes", "environment"], source: plain('{ id: "kiosk", runtime: "kiosk", title: "Ticket kiosk" }'), finding: "R3", pending: { client: "WF-8" } }
];

const CLIENT_CHECK = `
import { pathToFileURL } from "node:url";
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";

const say = (value) => console.log("RESULT " + JSON.stringify(value));
const refused = (stage, error) => say({ refused: true, stage, name: error?.name, code: error?.code, message: error instanceof Error ? error.message : String(error) });
let environment;
try {
  environment = (await import(pathToFileURL(process.argv[2]).href)).default;
} catch (error) {
  refused("the definition", error);
  process.exit(0);
}
let client;
try {
  client = createEnvironmentClient(environment, { connection: { url: "ws://127.0.0.1:9" }, clientId: "wrong-definition-check", capture: async () => ({ settled: true, nodes: [] }), perform: async () => ({}) });
} catch (error) {
  refused("createEnvironmentClient", error);
  process.exit(0);
}
try {
  const started = await Promise.race([client.start().then(() => "started"), new Promise((resolve) => setTimeout(() => resolve("reached the connection"), ${CLIENT_REFUSES_WITHIN_MS - 1000}))]);
  say({ refused: false, went: started });
} catch (error) {
  refused("start", error);
}
process.exit(0);
`;

/** Tries the file as `fluxiq dev`'s host module. */
async function tryEngine(engineBin, directory, file) {
  const engine = spawnNode(engineBin, ["dev", "--data-dir", path.join(directory, "engine-data"), "--port", "0", "--gateway-port", "0"], {
    env: { ...process.env, FLUXIQ_HOST_MODULE: file, FLUXIQ_DOMAIN_ID: "", FLUXIQ_HOST_DOMAIN: "", FLUXIQ_PUBLIC_CLIENT_WS_URL: "" }
  });
  try {
    const first = await Promise.race([
      engine.next("fluxiq.ready", ENGINE_REFUSES_WITHIN_MS).then(() => ({ ready: true }), (error) => ({ endedFirst: error.message })),
      engine.exited.then((ended) => ({ ended })),
      delay(ENGINE_REFUSES_WITHIN_MS, undefined, { ref: false }).then(() => ({ timedOut: true }))
    ]);
    // `next` rejects when the process ends first; the exit then wins the race, or the engine really is ready.
    if (first?.ready) return { refused: false, said: engine.output() };
    if (first?.timedOut) return { refused: false, said: `${engine.output()} (it neither came up nor ended in ${ENGINE_REFUSES_WITHIN_MS} ms)` };
    await engine.exited.catch(() => undefined);
    return { refused: true, ended: engine.child.exitCode, said: engine.output() };
  } finally {
    await engine.kill();
  }
}

/** Tries the file as a client's environment. */
async function tryClient(directory, file) {
  const script = path.join(directory, "client-check.mjs");
  writeFileSync(script, CLIENT_CHECK);
  const child = spawnNode(script, [file], { env: process.env });
  await Promise.race([child.exited, delay(CLIENT_REFUSES_WITHIN_MS + 20_000, undefined, { ref: false }).then(() => child.kill())]);
  const text = child.output();
  const line = text.split(/\r?\n/u).find((each) => each.startsWith("RESULT "));
  return line ? { ...JSON.parse(line.slice(7)), said: text } : { refused: true, stage: "the process", message: text, said: text };
}

/** The error an engine's output ends in: the line that names an error class and says what it was, else the first words that are not a stack trace. */
function wordsOf(text) {
  const lines = text.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== "" && !/^at\s/u.test(line));
  return lines.find((line) => /^\w*Error\b[:\s]/u.test(line)) ?? lines.slice(0, 4).join(" | ");
}

export default {
  about: "wrong environment definitions are refused through fluxiq dev and through createEnvironmentClient, before anything runs, in words that name the part and say what to do",
  world: "hub",
  task: "set-two",
  async play({ stage, row, say }) {
    const { engineBin } = await useBuiltPackages();
    const home = path.join(stage.directory, "definitions");
    // These files import the packages by name, so they live under the harness, as the run's folder does.
    mkdirSync(home, { recursive: true });

    for (const each of CASES) {
      const directory = path.join(home, each.name);
      mkdirSync(directory, { recursive: true });
      const file = path.join(directory, "environment.mjs");
      writeFileSync(file, each.source);
      const found = each.finding ? ` (${each.finding})` : "";

      const dev = await tryEngine(engineBin, directory, file);
      say(`${each.name} through fluxiq dev: ${dev.refused ? `refused, "${wordsOf(dev.said)}"` : "ACCEPTED"}`);
      const devWords = wordsOf(dev.said);
      row(`${each.name}${found}: fluxiq dev refuses it before it is ready`, dev.refused, [`The engine came up ready on a definition that is wrong.`], waiting(each.pending?.dev));
      row(`${each.name}${found}: fluxiq dev names the part`, dev.refused && each.mentions.some((word) => devWords.toLowerCase().includes(word.toLowerCase())), [`It said: ${devWords || "nothing"}. It was to name one of: ${each.mentions.join(", ")}.`], waiting(each.pending?.dev));
      row(`${each.name}${found}: fluxiq dev is not a crash and says what to do`, dev.refused && !CRASH.test(devWords) && SAYS_WHAT_TO_DO.test(devWords), [`It said: ${devWords || "nothing"}.`], waiting(each.pending?.dev));

      const client = await tryClient(directory, file);
      say(`${each.name} through createEnvironmentClient: ${client.refused ? `refused at ${client.stage}, "${client.message}"` : `ACCEPTED (${client.went})`}`);
      row(`${each.name}${found}: createEnvironmentClient refuses it before it connects`, client.refused === true, [`The client went on: ${client.went}. It was to refuse the definition first.`], waiting(each.pending?.client));
      row(`${each.name}${found}: createEnvironmentClient names the part`, client.refused === true && each.mentions.some((word) => String(client.message).toLowerCase().includes(word.toLowerCase())), [`It said: ${client.message ?? "nothing"}. It was to name one of: ${each.mentions.join(", ")}.`], waiting(each.pending?.client));
      row(`${each.name}${found}: createEnvironmentClient is not a crash and says what to do`, client.refused === true && !CRASH.test(String(client.message)) && SAYS_WHAT_TO_DO.test(String(client.message)), [`It said: ${client.name ?? ""} ${client.message ?? "nothing"}.`], waiting(each.pending?.client));
    }
  }
};
