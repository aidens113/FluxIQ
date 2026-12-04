// What a client calls things in an answer (a column's key and label, a nested
// key, the names a call was read by, the place of a list) is its text like any
// cell is: it passes the same screen wherever anyone reads it, and the rows
// captured keep everything but a secret.

import { defineEnvironment, environmentHeldValues, type EnvironmentDataResult } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { environmentCellForModel, environmentColumnId, environmentDataAnswer, environmentExtractionAccount, environmentRecordOutput, environmentRecordSchema, environmentRowsRange, EnvironmentRunData, readEnvironmentData } from "../index.ts";
import { SCOPE, ticketData, ticketResult } from "./ticket-data.ts";

const NONE = environmentHeldValues([]);
const CREDENTIAL = "sk-abcdef0123456789abcdef0123";
const HELD = "drawer 4471";

/** Everything anyone may read of an answer: the model's preview, its later ranges, the saved schema and dataset, and the account a chat and a judge read. */
function everythingSaid(result: EnvironmentDataResult, held = NONE): string {
  const data = ticketData(result);
  const runData = new EnvironmentRunData();
  const said = environmentDataAnswer({ environment: kioskEnvironment, data, held, runData, scope: SCOPE });
  const range = environmentRowsRange(runData, SCOPE, { run: (said.evidence.data as JsonObject).run!, startIndex: 0, endIndexExclusive: data.rows.length });
  return JSON.stringify([said, range, environmentRecordSchema(data, { held }), environmentRecordOutput("kiosk.read", data, held), environmentExtractionAccount(kioskEnvironment, data, held)]);
}

describe("a column's label", () => {
  const labelled = (label: string): EnvironmentDataResult => ticketResult(1, { columns: [{ key: "price", label }], rows: [{ price: 4 }] });

  it("that is shaped as a credential is said by nobody, and the column goes by its id", () => {
    const said = everythingSaid(labelled(`Price ${CREDENTIAL}`));
    expect(said).not.toContain(CREDENTIAL);
    expect(environmentRecordSchema(ticketData(labelled(`Price ${CREDENTIAL}`)))!.fields).toMatchObject([{ id: "price", label: "price" }]);
  });

  it("that holds a value the model is not shown is said by nobody", () => {
    expect(everythingSaid(labelled(`Price at ${HELD}`), environmentHeldValues([HELD]))).not.toContain("4471");
    expect(everythingSaid(labelled("Price at the door"), environmentHeldValues([HELD]))).toContain("Price at the door");
  });

  it("that repeats a secret the answer holds is said by nobody, the captured columns included", () => {
    const rows = [{ price: 4, item: { ref: "r-1", attributes: { text: "Deck", pin: "PIN-7F3Q" }, secret: ["pin"] } as unknown as JsonValue }];
    const result = ticketResult(1, { columns: [{ key: "price", label: "Price for PIN-7F3Q" }, { key: "item", node: true }], rows });
    expect(everythingSaid(result)).not.toContain("PIN-7F3Q");
    expect(JSON.stringify(ticketData(result).columns.map(({ label }) => label))).not.toContain("PIN-7F3Q");
  });
});

describe("a column's key", () => {
  it("that is shaped as a credential names no column, and its values stay with the captured row", () => {
    const result = ticketResult(1, { columns: [{ key: "price" }, { key: CREDENTIAL }], rows: [{ price: 4, [CREDENTIAL]: "kept whole" }] });
    const data = ticketData(result);
    expect(data.columns.map(({ key }) => key)).toEqual(["price"]);
    expect(JSON.stringify(data.rows[0]!.not_shown)).toContain("kept whole");
    expect(everythingSaid(result)).not.toMatch(/sk-abc|kept whole/u);
  });

  it("that repeats a secret of the answer is written nowhere, and its values stay with the captured row", () => {
    const node = { ref: "r-1", attributes: { text: "Deck", pin: "PIN-7F3Q" }, secret: ["pin"] } as unknown as JsonValue;
    const result = ticketResult(1, { columns: [{ key: "at PIN-7F3Q" }, { key: "PIN-7F3Q" }, { key: "item", node: true }], asked: [], rows: [{ "at PIN-7F3Q": "one", "PIN-7F3Q": "other", item: node }] });
    const data = ticketData(result);
    expect(JSON.stringify(data)).not.toContain("PIN-7F3Q");
    expect(JSON.stringify(data.rows[0]!.not_shown)).toMatch(/"one".*"other"/u);
  });

  it("is no digest of a secret: a withheld key has no id", () => {
    const node = { ref: "r-1", attributes: { text: "Deck", pin: "9137" }, secret: ["pin"] } as unknown as JsonValue;
    const result = ticketResult(1, { columns: [{ key: "9137" }, { key: "item", node: true }], asked: [], rows: [{ "9137": "one", item: node }] });
    expect(JSON.stringify(ticketData(result))).not.toContain(environmentColumnId("9137"));
  });
});

describe("the names a call was read by, and the place of a list", () => {
  it("pass the same screen", () => {
    const assumptions = [{ path: `fields.${CREDENTIAL}`, written: CREDENTIAL, column: "price", how: "nearest" as const, score: 0.7 }, { path: "fields.1", written: `cost at ${HELD}`, column: "price", how: "nearest" as const, score: 0.6 }];
    const said = everythingSaid(ticketResult(1, { assumptions }), environmentHeldValues([HELD]));
    expect(said).not.toMatch(/sk-abc|4471/u);
    expect(said).toContain("\"readAs\":\"price\"");
  });

  it("repeat no secret of the answer", () => {
    const said = everythingSaid(ticketResult(1, { assumptions: [{ path: "fields.PIN-7F3Q", written: "PIN-7F3Q", column: "price", how: "nearest", score: 0.7 }], list: { key: "tickets", place: "part=PIN-7F3Q" } }));
    expect(said).not.toContain("PIN-7F3Q");
  });
});

describe("a nested key", () => {
  const cell = (value: JsonValue): string => String(environmentCellForModel(kioskEnvironment, value, NONE));

  it("that names an attribute the environment does not show, in any spelling, is left out with its value", () => {
    for (const key of ["handle", "Handle", "HANDLE", "h_a_n_d_l_e", "P.i.n", "Ref", "SECRET"]) {
      const said = cell({ text: "Deck", inner: [{ [key]: "kept-1", seats: 4 }] });
      expect([key, said]).toEqual([key, JSON.stringify({ text: "Deck", inner: [{ seats: 4 }] })]);
    }
  });

  it("is screened as the words around it are", () => {
    expect(cell({ inner: { [CREDENTIAL]: 1 } })).not.toContain(CREDENTIAL);
  });
});

describe("a bare list's undeclared keys", () => {
  it("are shown only where the environment shows an attribute so named, and stay captured", () => {
    const environment = defineEnvironment({ ...kioskEnvironment, attributes: { ...kioskEnvironment.attributes, seats: { showToModel: true } } });
    const reading = readEnvironmentData(environment, environmentNodeRules(environment), [{ text: "Harbour tour", seats: 4, margin: "kept-1" }]);
    if (reading.status !== "rows") throw new Error("no rows");
    const said = environmentDataAnswer({ environment, data: reading.data, held: NONE, runData: new EnvironmentRunData(), scope: SCOPE });
    expect(said.evidence.data).toMatchObject({ columns: ["text", "seats"], rows: [["Harbour tour", 4]], columnsCapturedButNotShown: 1 });
    expect(JSON.stringify([said, environmentRecordOutput("kiosk.read", reading.data)])).not.toMatch(/margin|kept-1/u);
    expect(reading.data.rows[0]).toMatchObject({ not_shown: { attributes: { margin: "kept-1" } } });
  });
});
