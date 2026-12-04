// The records world's starting ledger, and the rules of its list: which lines are listed, and in
// which part.
//
// The client keeps the truth and the tasks' oracles read it, so both import this file: it makes the
// same 300 lines every time, with nothing random in it.
//
// What the ledger holds on purpose:
//
// - **Near twins.** Four lines whose names differ in one word or one digit, or not at all:
//   "Harlow Timber Supply 12" in Whitby (account 1147), "Harlow Timber Supply 21" in Whitby
//   (account 1174), "Harlow Timber Supplies 12" in Whitby (account 1217), and a second
//   "Harlow Timber Supply 12" in Selby (account 1271).
// - **Lines entered twice.** Five lines are a second entry of an earlier line, alike in every column,
//   the account included. Nothing the program shows tells the two apart but where they stand.
// - **A part at a time.** The list shows 40 lines at a time.

/** How many lines the list shows at a time. */
export const LINES_A_PART = 40;

export const TOWNS = ["Whitby", "Selby", "Thirsk", "Ripon", "Malton", "Skipton", "Otley", "Filey"];
const FIRST = ["Castle", "Abbey", "Moor", "Dale", "Bridge", "Quarry", "Orchard", "Forge", "Tannery", "Wharf", "Beacon", "Fell", "Garth", "Holme", "Ings", "Kirk", "Lund", "Marsh", "Nab", "Pike"];
const TRADE = ["Mill Feeds", "Brick Works", "Rope Makers", "Glass Works", "Seed Merchants", "Cart Wrights", "Tool Hire", "Dairy", "Print Shop", "Coal Yard", "Wool Store", "Boat Yard", "Nail Works", "Bakery", "Saw Mill"];

/** Lines that are a second entry of an earlier line: the later line's number, and the line it repeats. */
export const ENTERED_TWICE = { 133: 33, 166: 66, 190: 30, 245: 45, 290: 110 };

/** Lines written by hand over what the pattern would have made. */
const BY_HAND = {
  30: { owed: 1012.25, paused: false },
  33: { owed: 955, paused: false },
  45: { owed: 1180.5, paused: false },
  66: { name: "Castle Mill Feeds 7", town: "Thirsk", owed: 950.5, paused: false },
  110: { owed: 640, paused: false },
  147: { name: "Harlow Timber Supply 12", town: "Whitby", owed: 412.5, paused: false },
  174: { name: "Harlow Timber Supply 21", town: "Whitby", owed: 415.25, paused: false },
  217: { name: "Harlow Timber Supplies 12", town: "Whitby", owed: 421.5, paused: false },
  271: { name: "Harlow Timber Supply 12", town: "Selby", owed: 412.5, paused: false }
};

/** A sequence of whole numbers that is the same every time: each call gives the next, from 0 up to `below`. */
function sequence(seed) {
  let at = seed;
  return (below) => {
    at = (at * 1103515245 + 12345) % 2147483648;
    return Math.floor((at / 2147483648) * below);
  };
}

/** The ledger as it starts: 300 lines, each `{ line, account, name, town, owed, opened, paused, limit }`. */
export function startingLines() {
  const next = sequence(20261203);
  const lines = [];
  // A name written by hand below is never also made by the pattern.
  const names = new Set(Object.values(BY_HAND).map((line) => line.name).filter(Boolean));
  for (let line = 1; line <= 300; line += 1) {
    let name;
    do {
      name = `${FIRST[next(FIRST.length)]} ${TRADE[next(TRADE.length)]} ${1 + next(40)}`;
    } while (names.has(name));
    names.add(name);
    const made = {
      line,
      account: 1000 + line,
      name,
      town: TOWNS[next(TOWNS.length)],
      // Money in quarters, so every amount is written the same way wherever it is read.
      owed: next(4800) / 4,
      opened: `${2019 + next(6)}-${String(1 + next(12)).padStart(2, "0")}-${String(1 + next(28)).padStart(2, "0")}`,
      paused: next(100) < 15,
      // Limits end in 5 or 0 and are never one a task asks for.
      limit: 200 + 50 * next(20)
    };
    lines.push({ ...made, ...BY_HAND[line] });
  }
  for (const [later, earlier] of Object.entries(ENTERED_TWICE)) lines[Number(later) - 1] = { ...lines[earlier - 1], line: Number(later) };
  return lines;
}

/** The columns two lines are alike in when one is a second entry of the other: everything the program shows of a line. */
export const SHOWN_COLUMNS = ["account", "name", "town", "owed", "opened", "paused", "limit"];

/** One line's shown columns as one text, so two lines can be compared. */
export function shownOf(line) {
  return JSON.stringify(SHOWN_COLUMNS.map((column) => line[column]));
}

/**
 * The lines the list holds now, in the program's own order, under what the person has set:
 * `find` (every word typed is in the name, whatever its capitals), `town` (the town is exactly this),
 * `least` (owes at least this much) and `hidePaused`.
 */
export function listedLines(lines, { find = "", town = "", least = 0, hidePaused = false } = {}) {
  const words = find.toLowerCase().split(/\s+/u).filter(Boolean);
  return lines.filter((line) => {
    if (words.some((word) => !line.name.toLowerCase().includes(word))) return false;
    if (town !== "" && line.town !== town) return false;
    if (line.owed < least) return false;
    return !(hidePaused && line.paused);
  });
}

/** How many parts a list of `count` lines has; an empty list has one empty part. */
export function partsOf(count) {
  return Math.max(1, Math.ceil(count / LINES_A_PART));
}
