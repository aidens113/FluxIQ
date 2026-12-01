import { describe, expect, it } from "vitest";
import { readClientGatewayCommandsForgotten } from "../forgotten-reading.ts";

describe("reading a client's acknowledgement of what it may forget", () => {
  it("takes a retirement's acknowledgement and a declaration's on the session it came on, as fresh lists", () => {
    const retired = ["command.1", "command.2"];
    const read = readClientGatewayCommandsForgotten({ retired, reporting: ["command.2"] }, "session.1");
    expect(read).toEqual({ retired: ["command.1", "command.2"], reporting: ["command.2"] });
    expect(read?.retired).not.toBe(retired);
    expect(readClientGatewayCommandsForgotten({ declarationSessionId: "session.1", reporting: [], extra: true }, "session.1")).toEqual({ declarationSessionId: "session.1", reporting: [] });
  });

  it("reads nothing at all from a payload that is malformed in any part", () => {
    const malformed: unknown[] = [
      undefined,
      null,
      "retired",
      [],
      { reporting: [] },
      { retired: [], declarationSessionId: "session.1", reporting: [] },
      { retired: ["command.1"] },
      { retired: "command.1", reporting: [] },
      { retired: ["command.1", 7], reporting: [] },
      { retired: [""], reporting: [] },
      { retired: ["command.1"], reporting: [null] },
      { declarationSessionId: 1, reporting: [] }
    ];
    for (const payload of malformed) expect(readClientGatewayCommandsForgotten(payload, "session.1"), JSON.stringify(payload) ?? "undefined").toBeUndefined();
  });

  it("reads nothing from a declaration's acknowledgement that names another session than the one it came on", () => {
    expect(readClientGatewayCommandsForgotten({ declarationSessionId: "session.2", reporting: [] }, "session.1")).toBeUndefined();
  });
});
