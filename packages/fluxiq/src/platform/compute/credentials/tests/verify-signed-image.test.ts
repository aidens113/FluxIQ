import { describe, expect, it } from "vitest";
import { verifyComputeSignedImage } from "../index.ts";
import { testImage, testReleaseKey } from "../../tests/compute-test-keys.ts";

describe("H1 signed images", () => {
  const release = testReleaseKey();
  const pinned = { repository: "registry.example.org/fluxiq", keys: [release.pinned] };

  it("accepts a digest in the pinned repository signed by a pinned release key", () => {
    expect(() => verifyComputeSignedImage(release.sign(testImage("registry.example.org/fluxiq/runner")), pinned)).not.toThrow();
  });

  it("refuses a tag, another repository, another key, a forged signature and a signature moved to another digest", () => {
    const tagged = { ...release.sign(testImage("registry.example.org/fluxiq/runner")), reference: "registry.example.org/fluxiq/runner:latest" };
    expect(() => verifyComputeSignedImage(tagged, pinned)).toThrow(/digest/u);
    expect(() => verifyComputeSignedImage(release.sign(testImage("evil.example.net/fluxiq/runner")), pinned)).toThrow(/repository/u);
    expect(() => verifyComputeSignedImage(release.sign(testImage("registry.example.org/fluxiq-evil/runner")), pinned)).toThrow(/repository/u);
    expect(() => verifyComputeSignedImage(testReleaseKey().sign(testImage("registry.example.org/fluxiq/runner")), pinned)).toThrow(/not signed/u);
    const moved = { ...release.sign(testImage("registry.example.org/fluxiq/runner", "a")), reference: testImage("registry.example.org/fluxiq/runner", "c") };
    expect(() => verifyComputeSignedImage(moved, pinned)).toThrow(/not signed/u);
  });
});
