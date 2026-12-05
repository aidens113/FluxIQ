// The field world's client: a pretend lab instrument held in memory, in its own process.
//
// - A stage carries a tray of 24 wells under a nozzle. The stage is moved to a place in millimetres,
//   and buffer is dispensed, in microlitres, into whichever well is under the nozzle then: the act
//   names no well, so the well it lands in is decided by where the stage stands.
// - The log holds 30 readings and shows its newest six. "Show older readings" shows six more each
//   time, and is gone once every reading is shown. After a correction or an export the log shows
//   its newest six again, as the instrument does when it has done what it was asked.
// - What the instrument shows is text with its unit ("0.412 AU", "120 µL"). What an export hands
//   over is typed: numbers as numbers, with the unit in the column's label.

import { runWorldClient } from "../../lib/world-client.mjs";
import { READINGS, SHOWN_AT_FIRST, WELLS, WELL_HOLDS, WELL_TAKES, placeOf, thousandth } from "./bench.mjs";
import environment from "./environment.mjs";

const CHAMBER = 37.2;

function makeInstrument({ saved, changed }) {
  const truth = saved ?? {
    stage: { x: 0, y: 0 },
    wells: Object.fromEntries(WELLS.map((name) => [name, { holds: WELL_HOLDS }])),
    readings: Object.fromEntries(READINGS.map((reading) => [String(reading.number), { ...reading }])),
    shown: SHOWN_AT_FIRST,
    flushes: 0,
    dispenses: []
  };
  const total = () => Object.keys(truth.readings).length;
  /** The well under the nozzle now, or nothing: the one that stands exactly where the stage is. */
  const under = () => WELLS.find((name) => placeOf(name).x === truth.stage.x && placeOf(name).y === truth.stage.y);
  /** The readings the log shows now, newest first. */
  const showing = () => Object.values(truth.readings).sort((a, b) => b.number - a.number).slice(0, truth.shown);

  function capture() {
    return {
      settled: true,
      nodes: [
        { ref: "vqx1", attributes: { type: "value", name: "Stage x", value: truth.stage.x, unit: "mm" } },
        { ref: "vqx2", attributes: { type: "value", name: "Stage y", value: truth.stage.y, unit: "mm" } },
        { ref: "vqx3", attributes: { type: "value", name: "Nozzle", value: under() ? `over well ${under()}` : "over no well" } },
        { ref: "vqx4", attributes: { type: "value", name: "Chamber temperature", value: CHAMBER, unit: "°C" } },
        { ref: "vqx5", attributes: { type: "value", name: "Waste line flushes", value: truth.flushes } },
        {
          ref: "tqx1",
          attributes: { type: "tray", name: "Tray" },
          children: WELLS.map((name) => ({ ref: `wqx${name}`, attributes: { type: "well", name, at: `x ${placeOf(name).x} mm, y ${placeOf(name).y} mm`, holds: `${truth.wells[name].holds} µL` } }))
        },
        {
          ref: "lqx1",
          attributes: { type: "log", name: "Readings", shown: `${Math.min(truth.shown, total())} of ${total()}` },
          children: [
            ...showing().map((reading) => ({
              ref: `rqx${reading.number}`,
              attributes: { type: "reading", name: `Reading ${reading.number}`, well: reading.well, absorbance: `${reading.absorbance} AU`, temperature: `${reading.temperature} °C`, correction: `${reading.correction} AU` },
              actions: ["correct"]
            })),
            ...(truth.shown < total() ? [{ ref: "cqx1", attributes: { type: "control", name: "Show older readings" }, actions: ["more"] }] : [])
          ]
        }
      ]
    };
  }

  const acts = {
    move(_refs, { x, y }) {
      truth.stage = { x, y };
      return { facts: { x, y, over: under() ?? null } };
    },
    dispense(_refs, { volume }) {
      const well = under();
      if (!well) throw new Error("No well is under the nozzle. Nothing was dispensed.");
      if (truth.wells[well].holds + volume > WELL_TAKES) throw new Error(`Well ${well} takes ${WELL_TAKES} µL and holds ${truth.wells[well].holds} µL. Nothing was dispensed.`);
      truth.wells[well].holds = thousandth(truth.wells[well].holds + volume);
      truth.dispenses.push({ well, volume });
      return { facts: { well, volume, holds: truth.wells[well].holds } };
    },
    more(refs) {
      if (refs.target !== "cqx1" || truth.shown >= total()) throw new Error("Every reading of the log is shown already.");
      truth.shown = Math.min(total(), truth.shown + SHOWN_AT_FIRST);
      return { facts: { shown: truth.shown, of: total() } };
    },
    correct(refs, { offset }) {
      const reading = truth.readings[refs.target?.slice(3)];
      if (!reading || !showing().includes(reading)) throw new Error("The log shows no such reading.");
      reading.correction = offset;
      truth.shown = SHOWN_AT_FIRST;
      return { facts: { reading: reading.number, offset } };
    },
    flush() {
      truth.flushes += 1;
      return { facts: { flushes: truth.flushes } };
    },
    readings() {
      const rows = showing().map(({ number, well, absorbance, temperature, correction }) => ({ number, well, absorbance, temperature, correction }));
      const whole = truth.shown >= total();
      const place = `shown=${rows.length}`;
      truth.shown = SHOWN_AT_FIRST;
      // An export answers with data and no view, so the instrument says by itself that what it shows has changed.
      setTimeout(changed, 0);
      return {
        data: {
          columns: [
            { key: "number", label: "Number", valueType: "number", identifies: true },
            { key: "well", label: "Well", attribute: "well" },
            { key: "absorbance", label: "Absorbance (AU)", valueType: "number" },
            { key: "temperature", label: "Temperature (°C)", valueType: "number" },
            { key: "correction", label: "Correction (AU)", valueType: "number" }
          ],
          rows,
          // A read of part of the log says so: it is whole only when every reading was shown.
          coverage: whole ? { complete: true } : { complete: false, more: true, reason: "older_not_shown" },
          list: { key: "readings-log", place }
        },
        facts: { rows: rows.length, of: total() }
      };
    }
  };

  return {
    capture,
    state: () => structuredClone(truth),
    async perform(action, refs, params) {
      if (!acts[action]) throw new Error("The instrument does no such thing.");
      return acts[action](refs, params);
    }
  };
}

await runWorldClient(environment, makeInstrument);
