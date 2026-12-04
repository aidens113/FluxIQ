// The hub world's client: a pretend home hub held in memory, in its own process.
//
// The truth is a flat set of values by key. Three of them change by themselves as time passes: the
// hub clock runs, the hall temperature moves toward its target while the heating mode says so, and
// the water tank warms while its boost is on and cools while it is off. When what the hub shows
// changes by itself, a new view is sent.

import { setTimeout as delay } from "node:timers/promises";
import { runWorldClient } from "../../lib/world-client.mjs";
import environment from "./environment.mjs";

/** Every value the hub has: its key, what it is, its name, and what can be done to it. */
const VALUES = [
  { key: "clock.seconds", kind: "reading", name: "Hub clock", unit: "s" },
  { key: "hall.temperature", kind: "reading", name: "Hall temperature", unit: "C", actions: ["wait_until"] },
  { key: "hall.target", kind: "number", name: "Hall target temperature", unit: "C", least: 5, most: 30, actions: ["set"] },
  { key: "hall.mode", kind: "choice", name: "Hall heating mode", choices: ["off", "heat", "cool"], actions: ["choose"] },
  { key: "tank.temperature", kind: "reading", name: "Water tank temperature", unit: "C", actions: ["wait_until"] },
  { key: "tank.boost", kind: "switch", name: "Water tank boost", actions: ["switch"] },
  { key: "kitchen.lamp", kind: "switch", name: "Kitchen lamp", actions: ["switch"] },
  { key: "kitchen.brightness", kind: "number", name: "Kitchen lamp brightness", unit: "%", least: 0, most: 100, actions: ["set"] },
  { key: "porch.lamp", kind: "switch", name: "Porch lamp", actions: ["switch"] },
  { key: "fan.speed", kind: "choice", name: "Bedroom fan speed", choices: ["off", "low", "high"], actions: ["choose"] },
  { key: "door.lock", kind: "switch", name: "Front door lock", actions: ["switch"] }
];
const BY_KEY = new Map(VALUES.map((value) => [value.key, value]));

const START = {
  "clock.seconds": 0, "hall.temperature": 17, "hall.target": 19, "hall.mode": "off", "tank.temperature": 20, "tank.boost": "off",
  "kitchen.lamp": "on", "kitchen.brightness": 80, "porch.lamp": "off", "fan.speed": "off", "door.lock": "off"
};
/** The hub's weekly schedule. It never changes. */
const SCHEDULE = [
  { day: "Monday", time: "06:30", sets: "Hall target temperature", setting: "21" },
  { day: "Monday", time: "22:00", sets: "Hall target temperature", setting: "16" },
  { day: "Wednesday", time: "18:00", sets: "Water tank boost", setting: "on" },
  { day: "Friday", time: "17:15", sets: "Porch lamp", setting: "on" },
  { day: "Saturday", time: "08:00", sets: "Bedroom fan speed", setting: "low" },
  { day: "Sunday", time: "23:30", sets: "Kitchen lamp", setting: "off" }
];

/** Degrees a second: the tank with its boost on and off, and the hall while heating or cooling. */
// `ANY_ENVIRONMENT_HUB_TANK_WARMS` makes the tank warm faster, to show what Core answers a call on a
// reading that has moved on since the model read it (README, "What the hub shows about Core").
const TANK_WARMS = Number(process.env.ANY_ENVIRONMENT_HUB_TANK_WARMS ?? 1);
const TANK_COOLS = 0.5;
const HALL_MOVES = 0.5;

function makeHub({ saved, changed }) {
  const truth = { ...START, ...saved?.values };
  let at = Date.now();
  let shown = "";

  /** Moves the values that change by themselves on to now. */
  function tick() {
    const now = Date.now();
    const seconds = (now - at) / 1000;
    at = now;
    truth["clock.seconds"] += seconds;
    truth["tank.temperature"] = truth["tank.boost"] === "on" ? Math.min(70, truth["tank.temperature"] + TANK_WARMS * seconds) : Math.max(20, truth["tank.temperature"] - TANK_COOLS * seconds);
    const hall = truth["hall.temperature"];
    const target = truth["hall.target"];
    if (truth["hall.mode"] === "heat" && hall < target) truth["hall.temperature"] = Math.min(target, hall + HALL_MOVES * seconds);
    if (truth["hall.mode"] === "cool" && hall > target) truth["hall.temperature"] = Math.max(target, hall - HALL_MOVES * seconds);
  }

  /** A value as the hub shows it: readings as whole numbers. */
  function read(key) {
    return BY_KEY.get(key).kind === "reading" ? Math.floor(truth[key]) : truth[key];
  }

  function values() {
    tick();
    return Object.fromEntries(VALUES.map((value) => [value.key, read(value.key)]));
  }

  function capture() {
    const now = values();
    shown = JSON.stringify(now);
    return {
      settled: true,
      nodes: VALUES.map((value) => ({
        ref: value.key,
        attributes: {
          kind: value.kind, address: value.key, name: value.name, value: now[value.key],
          ...(value.unit ? { unit: value.unit } : {}),
          ...(value.least === undefined ? {} : { range: `${value.least} to ${value.most}` }),
          ...(value.choices ? { choices: value.choices } : {})
        },
        actions: value.actions ?? []
      }))
    };
  }

  /** Whether anything is moving `key` up toward `atLeast`. */
  function rising(key, atLeast) {
    if (key === "tank.temperature") return truth["tank.boost"] === "on" && atLeast <= 70;
    if (key === "hall.temperature") return truth["hall.mode"] === "heat" && truth["hall.target"] >= atLeast;
    return false;
  }

  const acts = {
    set(value, { value: number }) {
      if (number < value.least || number > value.most) throw new Error(`${value.name} takes ${value.least} to ${value.most}.`);
      truth[value.key] = number;
    },
    choose(value, { choice }) {
      if (!value.choices.includes(choice)) throw new Error(`${value.name} can be ${value.choices.join(", ")}.`);
      truth[value.key] = choice;
    },
    switch(value, { on }) {
      truth[value.key] = on ? "on" : "off";
    },
    async wait_until(value, { atLeast }) {
      const started = Date.now();
      for (;;) {
        tick();
        if (truth[value.key] >= atLeast) return { waitedMs: Date.now() - started };
        if (!rising(value.key, atLeast)) throw new Error(`Nothing is moving ${value.name} up to ${atLeast}. It reads ${read(value.key)}.`);
        await delay(50);
      }
    }
  };

  // A new view goes out whenever what the hub shows has changed by itself.
  const ticker = setInterval(() => {
    if (JSON.stringify(values()) !== shown) changed();
  }, 250);
  ticker.unref?.();

  return {
    capture,
    state: () => ({ values: values(), schedule: SCHEDULE }),
    save: () => ({ values: { ...truth } }),
    /** Any version change puts the hub back as it started, so a situation can begin each run from the same hub. */
    setVersion() {
      Object.assign(truth, START);
      at = Date.now();
    },
    async perform(action, refs, params) {
      // The one act that is on no value: it reads the whole schedule, every column and every row.
      if (action === "schedule") {
        const columns = ["day", "time", "sets", "setting"].map((key) => ({ key }));
        return { data: { columns, rows: SCHEDULE, coverage: { complete: true } }, facts: { rows: SCHEDULE.length } };
      }
      const value = BY_KEY.get(refs.target);
      if (!value) throw new Error("The hub has no such value.");
      tick();
      const before = read(value.key);
      const told = await acts[action](value, params);
      return { facts: { key: value.key, before, after: read(value.key), ...told, values: values() } };
    }
  };
}

await runWorldClient(environment, makeHub);
