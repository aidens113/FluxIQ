// The commands world's client: a pretend storeroom keeper held in memory, in its own process.
//
// The truth is a list of parts, each with how many units are on hand, and the slips written for
// what was taken. Nothing is shown: every view holds no nodes. Everything is done and read by
// commands, which answer data.

import { runWorldClient } from "../../lib/world-client.mjs";
import environment from "./environment.mjs";

/** Every part the storeroom has, in its own order. Some names begin alike, and one code is the start of another. */
const PARTS = [
  { code: "B-2040", name: "steel bolt", shelf: "A", onHand: 900 },
  { code: "B-20", name: "steel bolt cover", shelf: "A", onHand: 400 },
  { code: "W-1180", name: "flat washer", shelf: "A", onHand: 1200 },
  { code: "H-3310", name: "brass hinge", shelf: "C", onHand: 600 },
  { code: "H-3311", name: "brass hinge plate", shelf: "C", onHand: 350 },
  { code: "E-7702", name: "copper elbow", shelf: "C", onHand: 500 },
  { code: "V-0915", name: "gate valve", shelf: "C", onHand: 220 },
  { code: "S-4406", name: "pine shim", shelf: "D", onHand: 800 },
  { code: "G-6123", name: "rubber gasket", shelf: "D", onHand: 640 }
];

const columns = (...keys) => keys.map((key) => ({ key }));

function makeStoreroom({ saved }) {
  const truth = saved ?? { parts: PARTS.map((part) => ({ ...part })), slips: [] };
  const byCode = (code) => truth.parts.find((part) => part.code === code);

  /** The part a command names by its code. A code the storeroom does not have is a failed command. */
  function named(code) {
    const part = byCode(code);
    if (!part) throw new Error(`The storeroom has no part with the code ${code}.`);
    return part;
  }

  const commands = {
    find({ name }) {
      const rows = truth.parts.filter((part) => part.name === name.trim().toLowerCase()).map(({ code, name: is, shelf, onHand }) => ({ code, name: is, shelf, onHand }));
      return { data: { columns: columns("code", "name", "shelf", "onHand"), rows, coverage: { complete: true } }, facts: { found: rows.map((row) => row.code) } };
    },
    take({ code, count }) {
      const part = named(code);
      if (count > part.onHand) throw new Error(`Only ${part.onHand} of ${code} are on hand.`);
      const before = part.onHand;
      part.onHand -= count;
      const slip = { slip: truth.slips.length + 1, code, taken: count, left: part.onHand };
      truth.slips.push(slip);
      return { data: { columns: columns("slip", "code", "taken", "left"), rows: [slip], coverage: { complete: true } }, facts: { slip: slip.slip, before, after: part.onHand } };
    },
    count({ code }) {
      const part = named(code);
      return { data: { columns: columns("code", "onHand"), rows: [{ code, onHand: part.onHand }], coverage: { complete: true } }, facts: { onHand: part.onHand } };
    },
    shelf({ shelf }) {
      const rows = truth.parts.filter((part) => part.shelf === shelf.trim().toUpperCase()).map(({ code, name, onHand }) => ({ code, name, onHand }));
      return { data: { columns: columns("code", "name", "onHand"), rows, coverage: { complete: true } }, facts: { rows: rows.length } };
    }
  };

  return {
    // Nothing to see: no nodes, ever.
    capture: () => ({ settled: true, nodes: [] }),
    state: () => ({ parts: truth.parts.map((part) => ({ ...part })), slips: truth.slips.map((slip) => ({ ...slip })) }),
    perform(action, refs, params) {
      return commands[action](params);
    }
  };
}

await runWorldClient(environment, makeStoreroom);
