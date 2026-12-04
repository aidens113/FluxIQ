import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT, automationStudioGatewayTraceSecretInputsWithheld } from "../index.ts";

const UNBINDABLE = "[withheld: secret]";
const PASSPHRASE = "heron-gravel-mint-52";

describe("automationStudioGatewayTraceSecretInputsWithheld", () => {
  const withheld = automationStudioGatewayTraceSecretInputsWithheld([{ name: "passphrase", text: PASSPHRASE }], UNBINDABLE);

  it("writes each occurrence of a secret input's value as the binding to its input, keeping the words around it", () => {
    expect(withheld(`the code is ${PASSPHRASE}, again ${PASSPHRASE}`)).toBe("the code is [secret input: passphrase], again [secret input: passphrase]");
    expect(withheld(PASSPHRASE)).toBe(AUTOMATION_STUDIO_GATEWAY_TRACE_SECRET_INPUT.marker("passphrase"));
  });

  it("gives back a text with no secret in it as it was", () => {
    expect(withheld("nothing to hide here")).toBe("nothing to hide here");
    expect(automationStudioGatewayTraceSecretInputsWithheld([], UNBINDABLE)("anything")).toBe("anything");
    expect(automationStudioGatewayTraceSecretInputsWithheld([{ name: "empty", text: "" }], UNBINDABLE)("anything")).toBe("anything");
  });

  it("withholds the value escaped for JSON or an address too, as no binding gives that text back", () => {
    const spaced = automationStudioGatewayTraceSecretInputsWithheld([{ name: "phrase", text: 'two "words" here' }], UNBINDABLE);
    expect(spaced('{"said":"two \\"words\\" here"}')).toBe(`{"said":"${UNBINDABLE}"}`);
    expect(spaced("q=two%20%22words%22%20here")).toBe(`q=${UNBINDABLE}`);
  });

  it("withholds overlapping occurrences as one stretch no binding gives back", () => {
    const overlapping = automationStudioGatewayTraceSecretInputsWithheld([{ name: "first", text: "abcd" }, { name: "second", text: "cdef" }], UNBINDABLE);
    expect(overlapping("x abcdef y")).toBe(`x ${UNBINDABLE} y`);
    expect(overlapping("abcd cdef")).toBe("[secret input: first] [secret input: second]");
  });

  it("names no input where two inputs hold the same value", () => {
    const same = automationStudioGatewayTraceSecretInputsWithheld([{ name: "first", text: PASSPHRASE }, { name: "second", text: PASSPHRASE }], UNBINDABLE);
    expect(same(PASSPHRASE)).toBe(UNBINDABLE);
  });

  it("reads the same when withheld twice, even for a value inside a marker's own words", () => {
    const once = withheld(`a ${PASSPHRASE} b`);
    expect(withheld(once)).toBe(once);
    const wordy = automationStudioGatewayTraceSecretInputsWithheld([{ name: "word", text: "secret" }], UNBINDABLE);
    expect(wordy("a secret b")).toBe("a [secret input: word] b");
    expect(wordy(wordy("a secret b"))).toBe("a [secret input: word] b");
  });
});
