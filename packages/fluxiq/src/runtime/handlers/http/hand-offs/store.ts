import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { NeedFinal } from "@fluxiq/contracts/fluxnode";
import { verifyHandOffSignature } from "../signature/index.ts";
import type { HandOffAuthentication, HandOffOpenInput, HandOffOpened, HandOffSettlement } from "./types.ts";

/** The longest delay `setTimeout` can count; a longer one fires at once, so a longer wait is counted in steps. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

type Entry = {
  handlerId: string;
  needId: string;
  permission: boolean;
  tokenHash: Buffer;
  secret: string;
  untilMs: number;
  settled: NeedFinal | undefined;
  resolve: (final: NeedFinal) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
};

function hashToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

function sameFinal(left: NeedFinal, right: NeedFinal): boolean {
  if (left.outcome !== right.outcome) return false;
  return left.outcome === "resolved" || (right.outcome === "declined" && left.reason === right.reason);
}

/**
 * The hand-offs this engine holds open, in process: a run waits in place for its answer, as the
 * conversation port holds a run, rather than parking durably. Each lives from the request until
 * its `untilMs`, its need ends elsewhere, or the handler's answer made it moot; after that a
 * callback finds nothing (410). A callback token is kept only as its SHA-256 hash.
 */
export class AutomationStudioHandOffs {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;

  constructor(options: { now?: (() => number) | undefined } = {}) {
    this.now = options.now ?? Date.now;
  }

  /** Opens a hand-off until `untilMs`; past it, the answer is declined `deadline`. */
  open(input: HandOffOpenInput): HandOffOpened {
    const handOffId = `ho_${randomBytes(16).toString("hex")}`;
    const token = randomBytes(32).toString("base64url");
    let resolve: (final: NeedFinal) => void = () => undefined;
    const final = new Promise<NeedFinal>((settle) => {
      resolve = settle;
    });
    const entry: Entry = { handlerId: input.handlerId, needId: input.needId, permission: input.permission, tokenHash: hashToken(token), secret: input.secret, untilMs: input.untilMs, settled: undefined, resolve, timer: undefined };
    this.entries.set(handOffId, entry);
    this.schedule(handOffId, entry);
    return { handOffId, token, final };
  }

  /** The endpoint took the need: it now has until `untilMs`. */
  handOver(handOffId: string, untilMs: number): void {
    const entry = this.entries.get(handOffId);
    if (entry === undefined) return;
    entry.untilMs = untilMs;
    this.schedule(handOffId, entry);
  }

  /** Ends a hand-off: `final` is its answer unless a callback already settled it, and later callbacks find nothing. */
  end(handOffId: string, final: NeedFinal): void {
    const entry = this.entries.get(handOffId);
    if (entry === undefined) return;
    clearTimeout(entry.timer);
    this.entries.delete(handOffId);
    if (entry.settled === undefined) entry.resolve(final);
  }

  /** Ends every hand-off one handler holds for one need: the need was answered elsewhere, its turn ended, or the run stopped. */
  endNeed(handlerId: string, needId: string, final: NeedFinal): void {
    for (const [handOffId, entry] of [...this.entries]) {
      if (entry.handlerId === handlerId && entry.needId === needId) this.end(handOffId, final);
    }
  }

  /** Checks a callback's bearer token and signature against an open hand-off, in constant time. */
  authenticate(handOffId: string, token: string, signature: string | null | undefined, rawBody: string): HandOffAuthentication {
    const entry = this.entries.get(handOffId);
    if (entry === undefined) return { ok: false, why: "unknown" };
    const tokenMatches = timingSafeEqual(hashToken(token), entry.tokenHash);
    const signed = verifyHandOffSignature(entry.secret, signature, rawBody, this.now());
    return tokenMatches && signed ? { ok: true, permission: entry.permission } : { ok: false, why: "unauthorized" };
  }

  /** Settles an open hand-off with an authenticated callback's answer. The first answer wins. */
  settle(handOffId: string, final: NeedFinal): HandOffSettlement {
    const entry = this.entries.get(handOffId);
    if (entry === undefined || this.now() >= entry.untilMs) return "gone";
    if (entry.settled !== undefined) return sameFinal(entry.settled, final) ? "already_settled" : "conflict";
    entry.settled = final;
    entry.resolve(final);
    return "settled";
  }

  /** How many hand-offs are held, open or settled and not yet past their time. */
  heldCount(): number {
    return this.entries.size;
  }

  private schedule(handOffId: string, entry: Entry): void {
    clearTimeout(entry.timer);
    const delay = Math.max(0, entry.untilMs - this.now());
    entry.timer = setTimeout(() => {
      if (this.entries.get(handOffId) !== entry) return;
      if (this.now() < entry.untilMs) this.schedule(handOffId, entry);
      else this.end(handOffId, { outcome: "declined", reason: "deadline", note: "The handler's time ran out before it answered." });
    }, Math.min(delay, MAX_TIMER_DELAY_MS));
    entry.timer.unref?.();
  }
}
