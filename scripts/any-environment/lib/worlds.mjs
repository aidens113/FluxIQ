// Finds the worlds and situations of the harness and reads their tasks, refusing a malformed one
// in plain words before anything is started.

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { HARNESS_ROOT } from "./built-packages.mjs";

const WORLDS = path.join(HARNESS_ROOT, "worlds");
const SITUATIONS = path.join(HARNESS_ROOT, "situations");

/** The names of every world: each folder of `worlds/` that holds a `tasks.mjs`. */
export function worldNames() {
  return readdirSync(WORLDS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(WORLDS, entry.name, "tasks.mjs")))
    .map((entry) => entry.name)
    .sort();
}

/** The files of one world. */
export function worldFiles(name) {
  const directory = path.join(WORLDS, name);
  if (!/^[a-z][a-z0-9-]*$/u.test(name) || !existsSync(path.join(directory, "tasks.mjs"))) {
    throw new Error(`There is no world "${name}". The worlds are: ${worldNames().join(", ")}.`);
  }
  return { directory, environment: path.join(directory, "environment.mjs"), client: path.join(directory, "client.mjs"), tasks: path.join(directory, "tasks.mjs") };
}

/** One world's tasks, each checked. */
export async function loadTasks(world) {
  const loaded = await import(pathToFileURL(worldFiles(world).tasks).href);
  const tasks = loaded.default;
  if (!Array.isArray(tasks) || tasks.length === 0) throw new Error(`worlds/${world}/tasks.mjs must default-export a list of at least one task.`);
  for (const task of tasks) checkTask(world, task);
  const names = tasks.map((task) => task.name);
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice) throw new Error(`worlds/${world}/tasks.mjs has two tasks named "${twice}".`);
  return tasks;
}

/** One task of a world by name. */
export async function loadTask(world, name) {
  const tasks = await loadTasks(world);
  const task = tasks.find((each) => each.name === name);
  if (!task) throw new Error(`The world "${world}" has no task "${name}". Its tasks are: ${tasks.map((each) => each.name).join(", ")}.`);
  return task;
}

function checkTask(world, task) {
  const where = `worlds/${world}/tasks.mjs, task "${task?.name ?? "?"}"`;
  if (typeof task?.name !== "string" || !/^[a-z][a-z0-9-]*$/u.test(task.name)) throw new Error(`${where}: name must be lower-case words joined by dashes.`);
  if (typeof task.node?.spec?.goal !== "string") throw new Error(`${where}: node must be a FluxNode made by defineFluxNode.`);
  if (typeof task.simulate !== "function") throw new Error(`${where}: simulate(request) is missing.`);
  if (typeof task.oracle !== "function") throw new Error(`${where}: oracle({ before, after, acts, result, inputs }) is missing.`);
  if (task.node.spec.hasCheck !== true && typeof task.judge !== "function") throw new Error(`${where}: its FluxNode has no check, so the model judges every run, and the task has no judge(request) to answer as that model.`);
  if (task.inputs !== undefined && !Array.isArray(task.inputs) && typeof task.inputs !== "function") throw new Error(`${where}: inputs must be a list, one entry per run, or a function of the run's number.`);
  if (task.notLive !== undefined && typeof task.notLive !== "string") throw new Error(`${where}: notLive must be the reason, in words.`);
  if (task.pendingOn !== undefined && (typeof task.pendingOn.task !== "string" || typeof task.pendingOn.why !== "string")) throw new Error(`${where}: pendingOn must be { task, why }.`);
}

/**
 * The inputs of a task's run number `run`, counted from 1. A list gives one entry per run and is
 * read round again when there are more runs than entries; a function is asked.
 */
export function inputsOf(task, run) {
  if (typeof task.inputs === "function") return task.inputs(run);
  if (Array.isArray(task.inputs) && task.inputs.length > 0) return task.inputs[(run - 1) % task.inputs.length];
  return {};
}

/** The names of every situation: each `.mjs` file of `situations/`. */
export function situationNames() {
  return readdirSync(SITUATIONS).filter((file) => file.endsWith(".mjs")).map((file) => file.slice(0, -4)).sort();
}

/** One situation by name. */
export async function loadSituation(name) {
  const file = path.join(SITUATIONS, `${name}.mjs`);
  if (!/^[a-z][a-z0-9-]*$/u.test(name) || !existsSync(file)) throw new Error(`There is no situation "${name}". The situations are: ${situationNames().join(", ")}.`);
  const situation = (await import(pathToFileURL(file).href)).default;
  if (typeof situation?.play !== "function" || typeof situation.about !== "string" || typeof situation.world !== "string") {
    throw new Error(`situations/${name}.mjs must default-export { about, world, task, play }.`);
  }
  return { name, ...situation };
}
