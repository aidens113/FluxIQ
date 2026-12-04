// The odd world's client: a pretend cabinet held in memory, in its own process.

import { runWorldClient } from "../../lib/world-client.mjs";
import environment from "./environment.mjs";

/** Each drawer's key is a plain word that also stands in its label and in task goals. */
const START = { north: 12, south: 30, pantry: 7, dial: 0 };
const LABELS = { north: "North drawer", south: "South drawer", pantry: "Pantry drawer", dial: "Number dial" };

/** The cabinet's notes. A cell names a node's own ref (`north`) and uses words such as withheld and secret. */
export const NOTES = [
  { drawer: "north", says: "Spare keys are in south, not north." },
  { drawer: "south", says: "Count withheld until Friday; the secret shelf is empty." },
  { drawer: "pantry", says: "The token for the dial is 42." },
  { drawer: "dial", says: "[withheld] by order of north." }
];

function makeCabinet({ saved }) {
  const truth = { ...START, ...saved?.values };
  return {
    capture: () => ({
      settled: true,
      nodes: Object.keys(START).map((key) => ({
        ref: key,
        attributes: { key, label: LABELS[key], ...(key === "dial" ? { number: truth[key] } : { stock: truth[key] }) },
        actions: key === "dial" ? ["set_number"] : ["restock"]
      }))
    }),
    state: () => ({ values: { ...truth }, notes: NOTES }),
    save: () => ({ values: { ...truth } }),
    perform(action, refs, params) {
      if (action === "notes") return { data: { columns: [{ key: "drawer" }, { key: "says" }], rows: NOTES, coverage: { complete: true } }, facts: { rows: NOTES.length } };
      const key = refs.target;
      if (!(key in truth)) throw new Error("The cabinet has no such thing.");
      const before = truth[key];
      if (action === "restock") truth[key] += params.amount;
      else truth[key] = params.value;
      return { facts: { key, before, after: truth[key] } };
    }
  };
}

await runWorldClient(environment, makeCabinet);
