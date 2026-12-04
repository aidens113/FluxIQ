import type { EnvironmentViewEntry } from "../entry.ts";

/**
 * How like siblings are to the ones on from them, read from the first to the
 * last. Likeness is the share of their parts that two siblings have in common.
 *
 * A part only one kind of sibling has is in common with no other kind, so
 * siblings with the same other parts, and as many of them, are equally like any
 * one that is not of their own kind. A sibling is compared with the next of each
 * such group alone, however many stand between.
 */
export class EnvironmentSiblingLikeness {
  private at = -1;
  /** Each sibling's kind (the same parts), each kind's group, and each group's parts and how many of them other kinds have too. */
  private readonly kindAt: readonly number[];
  private readonly groupOf: readonly number[];
  private readonly groups: readonly { common: readonly number[]; size: number }[];
  /** Where the next sibling of the same kind, and of the same group, stands; none is past the last. */
  private readonly nextOfKind: Int32Array;
  private readonly nextOfGroup: Int32Array;
  /** The groups in the order their next siblings stand, as links, and the group each goes back behind once its next one is read. */
  private readonly after: Int32Array;
  private readonly before: Int32Array;
  private readonly behind: Int32Array;
  private readonly upcoming: Int32Array;
  private readonly stamped: Int32Array;

  constructor(siblings: readonly EnvironmentViewEntry[]) {
    const numbers = new Map<string, number>();
    const kinds = new Map<string, number>();
    const partsOf: (readonly number[])[] = [];
    this.kindAt = siblings.map((sibling) => numbered(kinds, partsOf, [...sibling.parts].map((part) => numberOf(numbers, part)).sort((one, other) => one - other)));
    const held = new Int32Array(numbers.size);
    for (const parts of partsOf) for (const part of parts) held[part]! += 1;
    const keys = new Map<string, number>();
    const groups: { common: readonly number[]; size: number }[] = [];
    this.groupOf = partsOf.map((parts) => {
      const common = parts.filter((part) => held[part]! > 1);
      const group = numberOf(keys, `${parts.length}:${common.join(",")}`);
      if (group === groups.length) groups.push({ common, size: parts.length });
      return group;
    });
    this.groups = groups;
    this.stamped = new Int32Array(numbers.size);
    this.nextOfKind = new Int32Array(siblings.length);
    this.nextOfGroup = new Int32Array(siblings.length);
    this.behind = new Int32Array(siblings.length);
    this.after = new Int32Array(groups.length + 1).fill(NONE);
    this.before = new Int32Array(groups.length + 1).fill(NONE);
    this.upcoming = new Int32Array(groups.length).fill(siblings.length);
    this.after[groups.length] = groups.length;
    this.before[groups.length] = groups.length;
    this.order(siblings.length);
  }

  /** Reads the next sibling: the widths, up to `most`, at which it is more like the one on than any nearer one. */
  next(most: number): number[] {
    const at = this.at += 1;
    const kind = this.kindAt[at]!;
    const own = this.groupOf[kind]!;
    this.unlink(own);
    if (this.behind[at] !== NONE) this.link(own, this.behind[at]!);
    this.upcoming[own] = this.nextOfGroup[at]!;
    const { common, size } = this.groups[own]!;
    for (const part of common) this.stamped[part] = at + 1;
    const last = Math.min(this.kindAt.length - 1, at + most);
    const like = this.nextOfKind[at]!;
    const out: number[] = [];
    let nearest = -1;
    for (let group = this.after[this.groups.length]!; group !== this.groups.length; group = this.after[group]!) {
      const place = this.upcoming[group]!;
      if (place > last || place >= like) break;
      const reach = this.likeness(size, group, at + 1);
      if (reach <= nearest) continue;
      nearest = reach;
      out.push(place - at);
    }
    if (like <= last) out.push(like - at);
    return out;
  }

  /** The share of their parts a sibling with `size` parts, its common ones marked by `stamp`, has with the group, not of its own kind. */
  private likeness(size: number, group: number, stamp: number): number {
    const other = this.groups[group]!;
    let shared = 0;
    for (const part of other.common) if (this.stamped[part] === stamp) shared += 1;
    return shared / (size + other.size - shared);
  }

  /** Orders the groups by where they first stand, from the last sibling back, keeping at each what reading it undoes. */
  private order(count: number): void {
    const kindNext = new Int32Array(this.groupOf.length).fill(count);
    for (let at = count - 1; at >= 0; at -= 1) {
      const kind = this.kindAt[at]!;
      const group = this.groupOf[kind]!;
      this.nextOfKind[at] = kindNext[kind]!;
      kindNext[kind] = at;
      this.nextOfGroup[at] = this.upcoming[group]!;
      this.upcoming[group] = at;
      this.behind[at] = this.before[group]!;
      if (this.before[group] !== NONE) this.unlink(group);
      this.link(group, this.groups.length);
    }
  }

  private link(group: number, behind: number): void {
    const next = this.after[behind]!;
    this.after[behind] = group;
    this.before[group] = behind;
    this.after[group] = next;
    this.before[next] = group;
  }

  private unlink(group: number): void {
    const [behind, next] = [this.before[group]!, this.after[group]!];
    this.after[behind] = next;
    this.before[next] = behind;
    this.before[group] = NONE;
  }
}

const NONE = -1;

function numberOf(numbers: Map<string, number>, name: string): number {
  const number = numbers.get(name) ?? numbers.size;
  numbers.set(name, number);
  return number;
}

function numbered(kinds: Map<string, number>, partsOf: (readonly number[])[], parts: readonly number[]): number {
  const kind = numberOf(kinds, parts.join(","));
  if (kind === partsOf.length) partsOf.push(parts);
  return kind;
}
