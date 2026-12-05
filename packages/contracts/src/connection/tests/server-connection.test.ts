// The server connection (I-8): every credential kind, the local default, and the addresses a client may use.
import { describe, expect, expectTypeOf, it } from "vitest";
import type { z } from "zod";
import { FLUXIQ_SERVER_CREDENTIAL_TYPES, fluxIQServerConnectionSchema, parseFluxIQServerConnection, type FluxIQServerConnection } from "../index.ts";

function codes(value: unknown): string[] {
  const parsed = parseFluxIQServerConnection(value);
  return parsed.ok ? [] : parsed.issues.map((issue) => `${issue.path} ${issue.code}`);
}

describe("parseFluxIQServerConnection", () => {
  it("takes an empty connection as the local engine in open mode", () => {
    expect(parseFluxIQServerConnection({})).toEqual({ ok: true, value: {} });
  });

  it("takes each credential type", () => {
    expect(FLUXIQ_SERVER_CREDENTIAL_TYPES).toEqual(["api-key", "paired-client", "panel-session"]);
    for (const credential of [{ type: "api-key", key: "fxk_live.abc" }, { type: "paired-client", token: "pair_0123456789" }, { type: "panel-session" }] as const) {
      expect(parseFluxIQServerConnection({ url: "https://getfluxiq.com", credential })).toEqual({ ok: true, value: { url: "https://getfluxiq.com", credential } });
    }
  });

  it("takes a signing key's PEM text as an api-key, line breaks and all", () => {
    const key = "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----\n";
    expect(parseFluxIQServerConnection({ credential: { type: "api-key", key } }).ok).toBe(true);
  });

  it("takes https anywhere and http only on this computer", () => {
    for (const url of ["https://getfluxiq.com", "https://fluxiq.example.org:8443/panel", "https://cloud.example.net", "http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
      expect(codes({ url }), url).toEqual([]);
    }
    for (const url of ["http://192.168.1.10:3000", "http://fluxiq.example.org", "ftp://getfluxiq.com", "getfluxiq.com", "https://user:pass@getfluxiq.com", "https://getfluxiq.com/#x"]) {
      expect(codes({ url }), url).toEqual(["/url connection.url"]);
    }
  });

  it("refuses unknown fields, an unknown type, an empty key and a token that cannot be a header", () => {
    expect(codes({ url: "https://getfluxiq.com", token: "x" })).toEqual([" unrecognized_keys"]);
    expect(codes({ credential: { type: "password", password: "x" } })).toEqual(["/credential/type invalid_union_discriminator"]);
    expect(codes({ credential: { type: "api-key", key: "  " } })).toEqual(["/credential/key connection.key_empty"]);
    expect(codes({ credential: { type: "paired-client", token: "two words" } })).toEqual(["/credential/token connection.token_form"]);
    expect(codes({ credential: { type: "panel-session", token: "x" } })).toEqual(["/credential unrecognized_keys"]);
    expect(codes({ credential: { type: "api-key" } })).toEqual(["/credential/key invalid_type"]);
  });

  it("leaves out a field given as undefined", () => {
    expect(parseFluxIQServerConnection({ url: undefined, credential: { type: "panel-session" } })).toEqual({ ok: true, value: { credential: { type: "panel-session" } } });
  });

  it("describes the frozen I-8 shape", () => {
    expectTypeOf<FluxIQServerConnection>().toEqualTypeOf<{ url?: string; credential?: { type: "api-key"; key: string } | { type: "paired-client"; token: string } | { type: "panel-session" } }>();
    expectTypeOf<FluxIQServerConnection>().toMatchTypeOf<z.input<typeof fluxIQServerConnectionSchema>>();
  });
});
