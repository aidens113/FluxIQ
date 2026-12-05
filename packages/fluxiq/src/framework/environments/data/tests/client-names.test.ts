// What a client calls things in an answer (a column's key and label, a nested
// key, the names a call was read by, the place of a list) is data like any cell
// is: said as it was answered, but for what is shaped as a credential.

import { defineEnvironment, type EnvironmentDataResult } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { environmentCellForModel, environmentColumnId, environmentDataAnswer, environmentExtractionAccount, environmentRecordOutput, environmentRecordSchema, environmentRowsRange, EnvironmentRunData, readEnvironmentData } from "../index.ts";
import { SCOPE, ticketData, ticketResult } from "./ticket-data.ts";

const CREDENTIAL = "sk-abcdef0123456789abcdef0123";

/** Everything anyone may read of an answer: the model's preview, its later ranges, the saved schema and dataset, and the account a chat and a judge read. */
function everythingSaid(result: EnvironmentDataResult): string {
  const data = ticketData(result);
  const runData = new EnvironmentRunData();
  const said = environmentDataAnswer({ environment: kioskEnvironment, data, runData, scope: SCOPE });
  const range = environmentRowsRange(runData, SCOPE, { run: (said.evidence.data as JsonObject).run!, startIndex: 0, endIndexExclusive: data.rows.length });
  return JSON.stringify([said, range, environmentRecordSchema(data), environmentRecordOutput("kiosk.read", data), environmentExtractionAccount(kioskEnvironment, data)]);
}

describe("a column's label", () => {
  const labelled = (label: string): EnvironmentDataResult => ticketResult(1, { columns: [{ key: "price", label }], rows: [{ price: 4 }] });

  it("that is shaped as a credential is said by nobody, and the column goes by its id", () => {
    const said = everythingSaid(labelled(`Price ${CREDENTIAL}`));
    expect(said).not.toContain(CREDENTIAL);
    expect(environmentRecordSchema(ticketData(labelled(`Price ${CREDENTIAL}`)))!.fields).toMatchObject([{ id: "price", label: "price" }]);
  });

  it("is the column's own words, whatever else of the answer says the same", () => {
    const item = { ref: "r-1", attributes: { text: "Deck", pin: "4471", path: "Price at the door" }, secret: ["pin"] } as unknown as JsonValue;
    const result = ticketResult(1, { columns: [{ key: "price", label: "Price at the door" }, { key: "item", node: true }], rows: [{ price: 4, item }] });
    expect(everythingSaid(result)).toContain("Price at the door");
    expect(everythingSaid(result)).not.toContain("4471");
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

  it("names its column whatever a node of the answer says", () => {
    const node = { ref: "r-1", attributes: { text: "Deck", pin: "price" }, secret: ["pin"] } as unknown as JsonValue;
    const data = ticketData(ticketResult(1, { columns: [{ key: "price" }, { key: "item", node: true }], asked: [], rows: [{ price: "one", item: node }] }));
    expect(data.rows[0]).toMatchObject({ [environmentColumnId("price")]: "one", item: { rowNode: { attributes: { text: "Deck" } } } });
  });
});

describe("the names a call was read by, and the place of a list", () => {
  it("are said as they were answered, but for what is shaped as a credential", () => {
    const assumptions = [{ path: `fields.${CREDENTIAL}`, written: CREDENTIAL, column: "price", how: "nearest" as const, score: 0.7 }, { path: "fields.1", written: "cost at screen/list/0", column: "price", how: "nearest" as const, score: 0.6 }];
    const said = everythingSaid(ticketResult(1, { assumptions, list: { key: "tickets", place: "part=2" } }));
    expect(said).not.toContain("sk-abc");
    expect(said).toContain("cost at screen/list/0");
    expect(said).toContain("\"readAs\":\"price\"");
    expect(said).toContain("part=2");
  });
});

describe("a nested key", () => {
  const cell = (value: JsonValue): string => String(environmentCellForModel(kioskEnvironment, value));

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
    const said = environmentDataAnswer({ environment, data: reading.data, runData: new EnvironmentRunData(), scope: SCOPE });
    expect(said.evidence.data).toMatchObject({ columns: [{ name: "text", type: "string" }, { name: "seats", type: "number" }], rows: [["Harbour tour", 4]], columnsCapturedButNotShown: 1 });
    expect(JSON.stringify([said, environmentRecordOutput("kiosk.read", reading.data)])).not.toMatch(/margin|kept-1/u);
    expect(reading.data.rows[0]).toMatchObject({ not_shown: { attributes: { margin: "kept-1" } } });
  });
});
