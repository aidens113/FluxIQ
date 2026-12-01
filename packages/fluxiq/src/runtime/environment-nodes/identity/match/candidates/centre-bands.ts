import type { EnvironmentNodeBounds } from "@fluxiq/contracts/environment-nodes";
import type { CandidateHits } from "./hits.ts";

/** Entry numbers sorted by one coordinate, and that coordinate in the same order. */
type Axis = { entries: Int32Array; coordinates: Float64Array };

/**
 * The centres of a column's boxes, sorted along each axis, so that every
 * candidate whose centre lies within a distance of a point is found by reading
 * only the narrower of the two bands that distance spans. The band is a
 * superset of the circle: a centre outside it is farther than the distance on
 * one axis alone. Centres are computed as the comparison computes them.
 */
export class CentreBands {
  readonly #positions: number[] = [];
  readonly #xs: number[] = [];
  readonly #ys: number[] = [];
  #axes: { x: Axis; y: Axis } | undefined;

  add(position: number, bounds: EnvironmentNodeBounds): void {
    this.#positions.push(position);
    this.#xs.push(bounds.x + bounds.width / 2);
    this.#ys.push(bounds.y + bounds.height / 2);
    this.#axes = undefined;
  }

  /** Every candidate whose centre is within `distance` of (`x`, `y`) on both axes. */
  near(x: number, y: number, distance: number): CandidateHits {
    this.#axes ??= { x: axisOf(this.#xs), y: axisOf(this.#ys) };
    const { x: across, y: down } = this.#axes;
    const reach = distance + 1e-9 * (Math.abs(x) + Math.abs(y) + distance + 1);
    const acrossRange = rangeOf(across.coordinates, x - reach, x + reach);
    const downRange = rangeOf(down.coordinates, y - reach, y + reach);
    const byX = acrossRange.end - acrossRange.start <= downRange.end - downRange.start;
    const [axis, range, others, centre] = byX ? [across, acrossRange, this.#ys, y] : [down, downRange, this.#xs, x];
    return {
      cost: range.end - range.start,
      visit: (found) => {
        for (let rank = range.start; rank < range.end; rank += 1) {
          const entry = axis.entries[rank] ?? 0;
          if (Math.abs((others[entry] ?? Number.NaN) - centre) <= reach) found(this.#positions[entry] ?? -1);
        }
      }
    };
  }
}

function axisOf(coordinates: readonly number[]): Axis {
  const entries = Int32Array.from(coordinates.keys()).sort((left, right) => (coordinates[left] ?? 0) - (coordinates[right] ?? 0));
  return { entries, coordinates: Float64Array.from(entries, (entry) => coordinates[entry] ?? 0) };
}

/** The ranks along a sorted axis whose coordinate lies in [low, high]. */
function rangeOf(values: Float64Array, low: number, high: number): { start: number; end: number } {
  return { start: firstPast(values, (value) => value < low), end: firstPast(values, (value) => value <= high) };
}

/** The first rank whose value no longer satisfies `before`, which holds for a prefix of the sorted values. */
function firstPast(values: Float64Array, before: (value: number) => boolean): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (before(values[middle] ?? 0)) low = middle + 1;
    else high = middle;
  }
  return low;
}
