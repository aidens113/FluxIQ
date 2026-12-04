// The records world's truth: a pretend records program held in memory.
//
// The truth is the ledger's 300 lines and what the person has set on the program: the fields that
// narrow the list, the part on show, and the record open in the pane.
//
// A row's ref is where it stands on the part on show ("row-3" is the third row). That is all a
// program like this has to point at a row with, so the same line has another ref once the list is
// narrowed or another part is shown, and a ref is good only for the view it came in.

import { LINES_A_PART, listedLines, partsOf, startingLines } from "./ledger.mjs";

/** The columns a read answers, as the newer data contract declares them. `row` is the line's own node, which a later step can act on. */
const COLUMNS = [
  { key: "account", label: "Account", valueType: "number", semanticType: "id", identifies: true },
  { key: "name", label: "Name", valueType: "string", semanticType: "text", identifies: true },
  { key: "town", label: "Town", valueType: "string", semanticType: "text" },
  { key: "owed", label: "Owed", valueType: "number", semanticType: "currency" },
  { key: "opened", label: "Opened", valueType: "string", semanticType: "date" },
  { key: "paused", label: "Paused", valueType: "boolean", semanticType: "flag" },
  { key: "limit", label: "Credit limit", valueType: "number", semanticType: "currency" },
  { key: "row", label: "Row", node: true }
];

/** The program: what `runWorldClient` asks of a world (`capture`, `perform`, `state`). */
export function makeRecords({ saved }) {
  const lines = saved?.lines ?? startingLines();
  const set = { find: "", town: "", least: 0, hidePaused: false, part: 1, goTo: "", open: null, ...saved?.set };

  const listed = () => listedLines(lines, set);

  /** The lines on the part on show. A part past the end of a list that got shorter is the last part. */
  function onShow() {
    const all = listed();
    set.part = Math.min(set.part, partsOf(all.length));
    const from = (set.part - 1) * LINES_A_PART;
    return { all, from, rows: all.slice(from, from + LINES_A_PART) };
  }

  /** A line as a row node's attributes: everything the program shows of it. */
  function rowAttributes(line) {
    return { kind: "row", label: line.name, account: line.account, line: line.line, town: line.town, owed: line.owed, opened: line.opened, paused: line.paused, limit: line.limit };
  }

  function capture() {
    const { all, from, rows } = onShow();
    const parts = partsOf(all.length);
    const open = set.open === null ? undefined : lines.find((line) => line.line === set.open);
    return {
      settled: true,
      nodes: [
        { ref: "ctl-find", attributes: { kind: "field", label: "Find", value: set.find }, actions: ["type"] },
        { ref: "ctl-town", attributes: { kind: "field", label: "Town is", value: set.town }, actions: ["type"] },
        { ref: "ctl-least", attributes: { kind: "field", label: "Owes at least", value: set.least }, actions: ["enter"] },
        { ref: "ctl-hide", attributes: { kind: "switch", label: "Hide paused", value: set.hidePaused }, actions: ["switch"] },
        { ref: "ctl-goto", attributes: { kind: "field", label: "Go to account", value: set.goTo }, actions: ["type"] },
        { ref: "ctl-go", attributes: { kind: "button", label: "Go" }, actions: ["press"] },
        {
          ref: "ctl-pane",
          attributes: { kind: "pane", label: "Open record" },
          children: open
            ? [
              { ref: "ctl-pane-account", attributes: { kind: "text", label: "Open account", value: open.account } },
              { ref: "ctl-pane-name", attributes: { kind: "text", label: "Open name", value: open.name } },
              { ref: "ctl-pane-town", attributes: { kind: "text", label: "Open town", value: open.town } },
              { ref: "ctl-pane-limit", attributes: { kind: "field", label: "Credit limit", value: open.limit }, actions: ["enter"] }
            ]
            : [{ ref: "ctl-pane-none", attributes: { kind: "text", label: "No record is open" } }]
        },
        {
          ref: "ctl-list",
          attributes: {
            kind: "list",
            label: "Records",
            showing: all.length === 0 ? "none of 0" : `${from + 1} to ${from + rows.length} of ${all.length}`,
            part: `${set.part} of ${parts}`
          },
          actions: ["read"],
          children: rows.map((line, index) => ({ ref: `row-${index + 1}`, attributes: rowAttributes(line), actions: ["pause"] }))
        },
        { ref: "ctl-previous", attributes: { kind: "button", label: "Previous part" }, actions: set.part > 1 ? ["press"] : [] },
        { ref: "ctl-next", attributes: { kind: "button", label: "Next part" }, actions: set.part < parts ? ["press"] : [] }
      ]
    };
  }

  /** The line a row ref points at on the part on show. */
  function lineAt(ref) {
    const found = /^row-(\d+)$/u.exec(ref ?? "");
    const line = found ? onShow().rows[Number(found[1]) - 1] : undefined;
    if (!line) throw new Error("There is no such row on the part on show.");
    return line;
  }

  /** Any change to what narrows the list shows its first part again. */
  function narrowed() {
    set.part = 1;
  }

  const acts = {
    type({ target }, { text }) {
      if (target === "ctl-find") set.find = text;
      else if (target === "ctl-town") set.town = text;
      else if (target === "ctl-goto") set.goTo = text;
      else throw new Error("Text can be typed only into a text field.");
      if (target !== "ctl-goto") narrowed();
      return { facts: { field: target, text, listed: listed().length } };
    },
    enter({ target }, { number }) {
      if (target === "ctl-least") {
        if (number < 0) throw new Error("Owes at least takes 0 or more.");
        set.least = number;
        narrowed();
        return { facts: { field: target, number, listed: listed().length } };
      }
      if (target === "ctl-pane-limit") {
        const open = lines.find((line) => line.line === set.open);
        if (!open) throw new Error("No record is open.");
        if (number < 0) throw new Error("A credit limit is 0 or more.");
        const before = open.limit;
        open.limit = number;
        return { facts: { field: target, line: open.line, account: open.account, before, after: number } };
      }
      throw new Error("A number can be entered only into a number field.");
    },
    switch({ target }, { on }) {
      if (target !== "ctl-hide") throw new Error("That is not a switch.");
      set.hidePaused = on;
      narrowed();
      return { facts: { field: target, on, listed: listed().length } };
    },
    press({ target }) {
      if (target === "ctl-go") {
        const wanted = set.goTo.trim();
        const found = lines.find((line) => String(line.account) === wanted);
        if (!found) throw new Error(wanted === "" ? "Type an account to go to first." : `No record has the account ${wanted}.`);
        set.open = found.line;
        return { facts: { button: target, line: found.line, account: found.account } };
      }
      const parts = partsOf(listed().length);
      if (target === "ctl-next" && set.part < parts) set.part += 1;
      else if (target === "ctl-previous" && set.part > 1) set.part -= 1;
      else throw new Error("There is no part that way.");
      return { facts: { button: target, part: set.part } };
    },
    pause({ target }, { paused }) {
      const line = lineAt(target);
      const before = line.paused;
      line.paused = paused;
      return { facts: { line: line.line, account: line.account, name: line.name, town: line.town, before, after: paused } };
    },
    read({ target }) {
      if (target !== "ctl-list") throw new Error("Only the list can be read.");
      const all = listed();
      return {
        data: {
          columns: COLUMNS,
          rows: all.map((line) => ({ account: line.account, name: line.name, town: line.town, owed: line.owed, opened: line.opened, paused: line.paused, limit: line.limit, row: { attributes: rowAttributes(line) } })),
          coverage: { complete: true },
          list: { key: "records.list" }
        },
        facts: { rows: all.length, lines: all.map((line) => line.line) }
      };
    }
  };

  return {
    capture,
    state: () => ({ lines: structuredClone(lines), set: { ...set } }),
    perform: (action, refs, params) => acts[action](refs, params)
  };
}
