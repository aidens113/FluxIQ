// One Node process the harness starts and talks to: the engine, a world's client, or a program.
//
// The harness and the process talk over Node's own channel between a parent and its child, the
// one `fluxiq dev` already uses to say it is ready. Nothing goes on a command line that should
// not be seen, and no port is opened for it. A message is `{ type, ... }`. A question is
// `{ type: "ask", id, op, ... }`, answered by `{ type: "answer", id, ok, value | error }`
// (the other side is `./control.mjs`).

import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Starts `node <script> <args>` with the channel open. `said` keeps everything it prints, in order.
 * `onLine` hears each whole line it prints, for a live watcher.
 */
export function spawnNode(script, args = [], options = {}) {
  const child = spawn(process.execPath, [script, ...args], { env: options.env ?? process.env, cwd: options.cwd, stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true });
  const said = [];
  const heard = [];
  const waiting = new Set();
  const asked = new Map();
  let asks = 0;
  let pendingLine = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      said.push(text);
      if (!options.onLine) return;
      const lines = (pendingLine + text).split(/\r?\n/u);
      pendingLine = lines.pop() ?? "";
      for (const line of lines) options.onLine(line);
    });
  }
  // Not the child's own "close": Node never sends it once this side has closed the channel, which is
  // how `stop()` asks a process to end. The process is gone when it has exited and both of its
  // streams have ended, so everything it printed is in `said`.
  const streamsEnded = [child.stdout, child.stderr].map((stream) => new Promise((resolve) => stream.once("close", resolve)));
  const exited = new Promise((resolve) => {
    child.once("exit", (code, signal) => {
      Promise.all(streamsEnded).then(() => {
        const reason = new Error(`The process ended (code ${code}, signal ${signal}) before it answered. It said:
${said.join("")}`);
        for (const pending of asked.values()) pending.reject(reason);
        asked.clear();
        for (const waiter of waiting) waiter.reject(reason);
        waiting.clear();
        resolve({ code, signal });
      });
    });
  });
  child.on("message", (message) => {
    if (message?.type === "answer" && asked.has(message.id)) {
      const pending = asked.get(message.id);
      asked.delete(message.id);
      if (message.ok) pending.resolve(message.value);
      else pending.reject(new Error(String(message.error)));
      return;
    }
    options.onMessage?.(message);
    for (const waiter of [...waiting]) {
      if (!waiter.matches(message)) continue;
      waiting.delete(waiter);
      waiter.resolve(message);
      return;
    }
    heard.push(message);
  });

  return {
    child,
    said,
    exited,
    /** Everything the process printed so far. */
    output: () => said.join(""),
    /** Whether the process is still running. */
    running: () => child.exitCode === null && child.signalCode === null,
    /** Sends one message. */
    send: (message) => new Promise((resolve, reject) => child.send(message, (error) => (error ? reject(error) : resolve()))),
    /**
     * Asks one question and waits for its answer. It rejects when the process has ended or ends
     * first, and after `timeoutMs`; `Infinity` waits as long as the process lives, for a question
     * whose answer is a whole run.
     */
    ask(op, payload = {}, timeoutMs = 60_000) {
      asks += 1;
      const id = asks;
      const answer = new Promise((resolve, reject) => {
        asked.set(id, { resolve, reject });
        if (!child.connected) {
          asked.delete(id);
          reject(new Error(`The process has ended or was let go, so it cannot be asked "${op}". It said:\n${said.join("")}`));
          return;
        }
        child.send({ type: "ask", id, op, ...payload }, (error) => {
          if (!error) return;
          asked.delete(id);
          reject(new Error(`The process could not be asked "${op}": ${error.message}. It said:\n${said.join("")}`));
        });
      });
      if (!Number.isFinite(timeoutMs)) return answer;
      return Promise.race([answer, delay(timeoutMs, undefined, { ref: false }).then(() => {
        asked.delete(id);
        throw new Error(`The process did not answer "${op}" in ${timeoutMs} ms. It said:\n${said.join("")}`);
      })]);
    },
    /** The next message of `type`, one already heard included. Rejects when the process ends first, or after `timeoutMs`. */
    next(type, timeoutMs = 120_000) {
      const matches = (message) => message?.type === type;
      const at = heard.findIndex(matches);
      if (at >= 0) return Promise.resolve(heard.splice(at, 1)[0]);
      if (child.exitCode !== null) return Promise.reject(new Error(`The process has ended and never said "${type}". It said:\n${said.join("")}`));
      const waiter = { matches };
      const message = new Promise((resolve, reject) => Object.assign(waiter, { resolve, reject }));
      waiting.add(waiter);
      return Promise.race([message, delay(timeoutMs, undefined, { ref: false }).then(() => {
        waiting.delete(waiter);
        throw new Error(`The process did not say "${type}" in ${timeoutMs} ms. It said:\n${said.join("")}`);
      })]);
    },
    /** Asks the process to end by itself, by closing the channel, and waits until it has. */
    async stop() {
      if (child.connected) child.disconnect();
      return await exited;
    },
    /** Ends the process at once, as a crash or a pulled plug does, and waits until it is gone. */
    async kill() {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      return await exited;
    }
  };
}
