import { describe, expect, it } from "vitest";
import { CentreBands } from "../centre-bands.ts";

let seed = 9;
function random(): number {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
}
const box = () => ({ x: Math.floor(random() * 400) - 50, y: Math.floor(random() * 2_000), width: Math.floor(random() * 120), height: Math.floor(random() * 40) });

describe("CentreBands", () => {
  it("finds every centre closer than the distance, and only centres within it on both axes", () => {
    let near = 0;
    for (let round = 0; round < 300; round += 1) {
      const boxes = Array.from({ length: 1 + Math.floor(random() * 60) }, box);
      const bands = new CentreBands();
      boxes.forEach((bounds, position) => bands.add(position, bounds));
      const [x, y, distance] = [random() * 400, random() * 2_000, 1 + random() * 200];
      const visited = new Set<number>();
      bands.near(x, y, distance).visit((position) => visited.add(position));
      boxes.forEach((bounds, position) => {
        const [centreX, centreY] = [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
        if (Math.hypot(centreX - x, centreY - y) < distance) {
          near += 1;
          expect(visited.has(position)).toBe(true);
        }
        if (visited.has(position)) expect(Math.max(Math.abs(centreX - x), Math.abs(centreY - y))).toBeLessThanOrEqual(distance + 1e-6);
      });
    }
    expect(near).toBeGreaterThan(100);
  });
});
