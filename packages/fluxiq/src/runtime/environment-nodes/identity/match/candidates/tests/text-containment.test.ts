import { describe, expect, it } from "vitest";
import { TextAutomaton } from "../text-automaton.ts";
import { TextContainment } from "../text-containment.ts";

let seed = 3;
function random(): number {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
}
/** A text over a tiny alphabet, so texts often hold one another; sometimes with a character outside the basic plane. */
function randomText(): string {
  const alphabet = ["a", "b", "a", " ", "c", "é", "😀"];
  return Array.from({ length: 1 + Math.floor(random() * 7) }, () => alphabet[Math.floor(random() * alphabet.length)] ?? "a").join("");
}

describe("TextAutomaton", () => {
  it("finds exactly the added texts occurring in a text", () => {
    for (let round = 0; round < 300; round += 1) {
      const texts = [...new Set(Array.from({ length: 1 + Math.floor(random() * 12) }, randomText))];
      const automaton = new TextAutomaton();
      texts.forEach((text, id) => automaton.add(text, id));
      const given = randomText() + randomText();
      const expected = texts.flatMap((text, id) => (given.includes(text) ? [id] : []));
      expect(automaton.occurring(given).sort((left, right) => left - right)).toEqual(expected);
    }
  });
});

describe("TextContainment", () => {
  it("visits exactly the candidates whose text holds the given one or lies inside it", () => {
    for (let round = 0; round < 300; round += 1) {
      const texts = Array.from({ length: 1 + Math.floor(random() * 30) }, randomText);
      const index = new TextContainment();
      texts.forEach((text, position) => index.add(position, text));
      const given = random() < 0.3 ? (texts[0] ?? "a") : randomText();
      const expected = texts.flatMap((text, position) => (text.includes(given) || given.includes(text) ? [position] : []));
      const visited = new Set<number>();
      const hits = index.related(given);
      hits.visit((position) => visited.add(position));
      expect([...visited].sort((left, right) => left - right)).toEqual(expected);
      expect(hits.cost).toBeGreaterThanOrEqual(0);
    }
  });
});
