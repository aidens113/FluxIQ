import { describe, expect, it } from "vitest";
import { CLIENT_GATEWAY_LOST_ANSWER_MARKERS, clientGatewayLostAnswerMarker } from "../index.ts";

describe("the marker of a lost answer", () => {
  it("is read from a payload's status, each closed word, and nothing else", () => {
    for (const marker of CLIENT_GATEWAY_LOST_ANSWER_MARKERS) expect(clientGatewayLostAnswerMarker({ status: marker })).toBe(marker);
    for (const payload of [undefined, null, "interrupted", ["interrupted"], {}, { status: "done" }, { status: ["interrupted"] }, { data: { status: "interrupted" } }]) expect(clientGatewayLostAnswerMarker(payload)).toBeUndefined();
  });
});
