import { describe, expect, it } from "vitest";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { environmentClients } from "../environment-clients.ts";

const clients = (title: string, sessions: string[] = []) => environmentClients({ ...kioskEnvironment, title }, { sessions: () => sessions });

describe("an environment's clients", () => {
  it("are connected while any has sent a view, two of them included", () => {
    expect(clients("Kiosk").connected()).toBe(false);
    expect(clients("Kiosk", ["session-1"]).connected()).toBe(true);
    expect(clients("Kiosk", ["session-1", "session-2"]).connected()).toBe(true);
  });

  it("say which to connect by the environment's own title, in plain words", () => {
    expect(clients("Kiosk").connect).toBe("Connect a Kiosk client, then carry this on.");
    expect(clients("Android phone").connect).toBe("Connect an Android phone client, then carry this on.");
  });
});
