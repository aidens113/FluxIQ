// What the lab instrument's client and its tasks both know about the instrument as it starts: its
// tray of wells and the readings its log holds. Importing this does nothing.

/** How far apart two wells stand, and how far the first stands from the tray's corner, in millimetres. */
const PITCH = 18;
const EDGE = 9;
const ROWS = ["A", "B", "C", "D"];
const COLUMNS = [1, 2, 3, 4, 5, 6];

/** A well's place in millimetres, from its name: "B3" stands at x 45, y 27. */
export function placeOf(name) {
  return { x: EDGE + (Number(name.slice(1)) - 1) * PITCH, y: EDGE + ROWS.indexOf(name[0]) * PITCH };
}

/** Every well of the tray, row by row, each holding 120 µL at the start. */
export const WELLS = ROWS.flatMap((row) => COLUMNS.map((column) => `${row}${column}`));
export const WELL_HOLDS = 120;
export const WELL_TAKES = 300;

/** How many readings the log shows at first, and how many more each "show older" brings. */
export const SHOWN_AT_FIRST = 6;

/** The readings the log starts with, oldest first. Reading 1 is the oldest. */
export const READINGS = Array.from({ length: 30 }, (_, index) => {
  const number = index + 1;
  return {
    number,
    well: WELLS[(number * 7) % WELLS.length],
    absorbance: Math.round((0.1 + ((number * 37) % 100) / 250) * 1000) / 1000,
    temperature: Math.round((36.8 + ((number * 13) % 9) / 10) * 10) / 10,
    correction: 0
  };
});

/** A sum of volumes or lengths as the instrument keeps it: to a thousandth. */
export const thousandth = (value) => Math.round(value * 1000) / 1000;
