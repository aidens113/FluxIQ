// Which addresses an environment client connects to: an encrypted one anywhere, a plain one only on this machine,
// and nothing else. A token travels on that socket, so a plain address to another machine would carry it in clear.

import { describe, expect, it } from "vitest";
import { environmentClientServerUrl } from "../index.ts";

const credential = { type: "paired-client" as const, token: "synthetic-token" };
const connect = (url: string): string => environmentClientServerUrl({ url, credential });

describe("environmentClientServerUrl", () => {
  it("allows an encrypted address to any machine, written as wss: or https:", () => {
    expect(connect("wss://gateway.test/client")).toBe("wss://gateway.test/client");
    expect(connect("https://gateway.test/client")).toBe("wss://gateway.test/client");
    expect(connect("HTTPS://gateway.test/client")).toBe("wss://gateway.test/client");
  });

  it("allows a plain address only to this machine, written as ws: or http:", () => {
    expect(connect("ws://127.0.0.1:4777/client")).toBe("ws://127.0.0.1:4777/client");
    expect(connect("ws://127.20.30.40:4777/client")).toBe("ws://127.20.30.40:4777/client");
    expect(connect("ws://localhost:4777/client")).toBe("ws://localhost:4777/client");
    expect(connect("ws://[::1]:4777/client")).toBe("ws://[::1]:4777/client");
    expect(connect("http://127.0.0.1:4777/client")).toBe("ws://127.0.0.1:4777/client");
    expect(connect("HTTP://localhost:4777/client")).toBe("ws://localhost:4777/client");
    expect(connect("http://[0:0:0:0:0:0:0:1]:4777/client")).toBe("ws://[::1]:4777/client");
  });

  it("refuses a plain address to another machine, whether written ws: or http:", () => {
    for (const url of ["ws://gateway.test/client", "http://gateway.test/client", "HTTP://gateway.test/client", "Ws://gateway.test/client", "http://10.0.0.5/client", "http://[2001:db8::1]/client"]) {
      expect(() => connect(url), url).toThrow("environment_client.insecure_url");
    }
  });

  it("refuses names that only look like this machine", () => {
    for (const url of ["ws://localhost./client", "ws://localhost.gateway.test/client", "ws://127.0.0.1.nip.io/client", "http://127.0.0.1.gateway.test/client", "ws://[::ffff:127.0.0.1]/client", "ws://localhost%2egateway.test/client", "ws://0.0.0.0/client"]) {
      expect(() => connect(url), url).toThrow(/environment_client\.(insecure_url|invalid_url)/u);
    }
  });

  it("judges the machine, never the user name in front of it", () => {
    expect(() => connect("ws://user:pw@gateway.test/client")).toThrow("environment_client.insecure_url");
    expect(() => connect("http://127.0.0.1@gateway.test/client")).toThrow("environment_client.insecure_url");
    expect(connect("ws://gateway.test@127.0.0.1/client")).toBe("ws://gateway.test@127.0.0.1/client");
  });

  it("refuses every other scheme", () => {
    for (const url of ["ftp://gateway.test/client", "file:///client", "data:text/plain,client", "mailto:desk@gateway.test","gopher://gateway.test/"]) {
      expect(() => connect(url), url).toThrow("environment_client.unsupported_url");
    }
  });

  it("allows a plain address to another machine only with allowUnencryptedConnection: true", () => {
    const optedIn = (url: string): string => environmentClientServerUrl({ url, credential }, { allowUnencryptedConnection: true });
    expect(optedIn("ws://gateway.test/client")).toBe("ws://gateway.test/client");
    expect(optedIn("http://10.0.0.5/client")).toBe("ws://10.0.0.5/client");
    expect(optedIn("wss://gateway.test/client"), "an encrypted address is unchanged").toBe("wss://gateway.test/client");
    expect(() => environmentClientServerUrl({ url: "ws://gateway.test/client", credential }, { allowUnencryptedConnection: false })).toThrow("environment_client.insecure_url");
    expect(() => environmentClientServerUrl({ url: "ws://gateway.test/client", credential }, {})).toThrow("environment_client.insecure_url");
  });

  it("never opts in for an API key, nor for any other scheme", () => {
    const apiKey = { type: "api-key" as const, key: "synthetic-key" };
    expect(() => environmentClientServerUrl({ url: "ws://gateway.test/client", credential: apiKey }, { allowUnencryptedConnection: true })).toThrow("environment_client.insecure_url");
    expect(() => environmentClientServerUrl({ url: "ws://gateway.test/client", credential: apiKey }, { allowUnencryptedConnection: true }), "the refusal says the option is never allowed with an API key").toThrow(/allowUnencryptedConnection is never allowed with an API key/u);
    for (const url of ["ftp://gateway.test/client", "file:///client", "gopher://gateway.test/"]) {
      expect(() => environmentClientServerUrl({ url, credential }, { allowUnencryptedConnection: true }), url).toThrow("environment_client.unsupported_url");
    }
  });
});
