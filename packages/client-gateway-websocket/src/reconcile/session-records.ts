// The session records a client keeps, and how far back they let it vouch
// (Core C8). Each session this client holds is recorded in the same storage
// area as the ids it received: every id received on that session was marked
// there, so a command sent on it with no mark never came, and the client may
// answer `not_seen` for it. Anything else is `unknown`.
//
// - **Recording.** A session is recorded when it becomes ready here; a
//   question about it waits for that write.
// - **Refusing to vouch.** When a command on a session could not be recorded
//   before it might run, that session is never vouched for again in this
//   process, and its stored record is forgotten once any pending write of it
//   has settled, so a slow write can never put it back afterwards. The command
//   that brought this about never waits on that write.
// - **Bounding.** A stored record is needed while its session is open here, a
//   kept mark or in-flight record names it, or the latest declaration applied
//   here named it. As each session new to this process becomes ready, the
//   records that need nothing and were already stored at the previous such
//   moment go: one generation of grace, so a declaration that follows a ready
//   can still name the session before it. A Core that never declares therefore
//   leaves only a couple behind. Dropping a record only ever turns a later
//   `not_seen` into `unknown`.
// - **Declarations.** A declaration lets go the session records it does not
//   name and does not spare (`./declaration.ts`), and is remembered as the
//   latest one applied.

import type { ClientGatewayUndeclared } from "./declaration.ts";
import { ClientGatewayHeldSessions } from "./held-sessions.ts";
import type { ClientGatewaySeenCommandStore } from "./seen-store.ts";

export type ClientGatewaySessionRecordsDeps = {
  readonly seen: ClientGatewaySeenCommandStore | undefined;
  readonly now: () => number;
  /** The sessions a kept received mark or in-flight record is tagged with. */
  readonly referenced: () => Promise<ReadonlySet<string>>;
  /** Runs a task once every retirement and declaration before it has finished. */
  readonly inTurn: (task: () => Promise<void>) => Promise<void>;
};

export class ClientGatewaySessionRecords {
  private readonly held = new ClientGatewayHeldSessions();
  /** The write of each open session's record, so a repeated ready call writes nothing more. */
  private readonly recording = new Map<string, Promise<void>>();
  /** Each session record write not yet settled, whether its session is still open or not. */
  private readonly writing = new Map<string, Promise<void>>();
  /**
   * Sessions on which a command could not be recorded before it might be
   * carried out: never vouched for again in this process. Kept until a
   * declaration lets the session go.
   */
  private readonly unvouched = new Set<string>();
  /** The session records stored when the last session new to this process became ready, before its own was written. */
  private storedAtLastReady: ReadonlySet<string> = new Set();
  /** The sessions the latest declaration applied here named. */
  private declaredSessions: ReadonlySet<string> = new Set();

  constructor(private readonly deps: ClientGatewaySessionRecordsDeps) {}

  /**
   * A session this client holds is ready: open here until `ended`, and
   * recorded. Called again for an open session, it writes nothing more. For a
   * session new to this process it also drops the records that need nothing,
   * and resolves once both are done.
   */
  ready(sessionId: string): Promise<void> {
    const isNew = this.held.ready(sessionId);
    const recorded = this.recording.get(sessionId);
    let write: Promise<void>;
    if (this.unvouched.has(sessionId)) write = Promise.resolve();
    else if (!isNew && recorded !== undefined) write = recorded;
    else write = this.record(sessionId);
    if (!isNew || this.deps.seen === undefined) return write;
    return bothSettled(write, this.deps.inTurn(async () => await this.dropUnneeded(sessionId)));
  }

  /** The session closed here. Its record stays in storage until it is no longer needed. */
  ended(sessionId: string): void {
    this.held.ended(sessionId);
    this.recording.delete(sessionId);
  }

  isOpen(sessionId: string): boolean {
    return this.held.isOpen(sessionId);
  }

  /** The sessions a declaration on `sessionId` leaves alone (`./held-sessions.ts`). */
  spared(sessionId: string): ReadonlySet<string> {
    return this.held.spared(sessionId);
  }

  /** Whether what this client keeps reaches back to a command sent on `sessionId`: a session its storage recorded and it still vouches for. */
  async reachesBack(sessionId: string | undefined): Promise<boolean> {
    const seen = this.deps.seen;
    if (sessionId === undefined || seen === undefined || this.unvouched.has(sessionId)) return false;
    await this.writing.get(sessionId)?.then(
      () => undefined,
      /* best-effort: only waits for the write; its failure went to whoever recorded the session, and the read below tells whether it landed */ () => undefined
    );
    if (this.unvouched.has(sessionId)) return false;
    return await seen.hasSession(sessionId);
  }

  /**
   * A command on `sessionId` may run unrecorded, so nothing on that session is
   * vouched for from now on: in this process at once, and after a restart once
   * its stored record is gone. A write of that record still pending is not
   * waited for; the record is forgotten after it settles.
   */
  async stopVouching(sessionId: string): Promise<void> {
    this.unvouched.add(sessionId);
    const seen = this.deps.seen;
    if (seen === undefined) return;
    const forget = async (): Promise<void> => await seen.forgetSession(sessionId);
    const pending = this.writing.get(sessionId);
    if (pending === undefined) {
      await forget().catch(
        /* best-effort: this process already refuses to vouch for the session; the failed write that brought us here goes to the host */ () => undefined
      );
      return;
    }
    // Not awaited: a stuck write must never hold up the command that brought us here.
    void pending.then(forget, forget).catch(
      /* best-effort: this process already refuses to vouch for the session; the failed write that brought us here goes to the host */ () => undefined
    );
  }

  /**
   * A command that named no session could not be recorded: it came on a
   * session open here now or on one this area recorded, so none of them is
   * vouched for. The open ones stop at once; the recorded ones once they can
   * be listed.
   */
  async stopVouchingForAny(): Promise<void> {
    for (const sessionId of this.held.openSessions()) await this.stopVouching(sessionId);
    const seen = this.deps.seen;
    if (seen === undefined) return;
    await seen.sessions().then(async (sessionIds) => {
      for (const sessionId of sessionIds) await this.stopVouching(sessionId);
    }).catch(
      /* best-effort: the failed write that brought us here goes to the host; the open sessions already stopped */ () => undefined
    );
  }

  /**
   * A declaration was applied: the session records it lets go are forgotten
   * first, so a question asked while the rest is forgotten is answered
   * `unknown`, never a wrong `not_seen`; and it is the latest declaration.
   */
  async forgetUndeclared(undeclared: ClientGatewayUndeclared, named: ReadonlySet<string>): Promise<void> {
    this.declaredSessions = named;
    const seen = this.deps.seen;
    if (seen !== undefined) {
      for (const sessionId of await seen.sessions()) {
        if (undeclared.session(sessionId)) await seen.forgetSession(sessionId);
      }
    }
    for (const sessionId of this.unvouched) {
      if (undeclared.session(sessionId)) this.unvouched.delete(sessionId);
    }
  }

  private record(sessionId: string): Promise<void> {
    const write = (async () => {
      await this.deps.seen?.markSession(sessionId, this.deps.now());
    })();
    this.recording.set(sessionId, write);
    this.writing.set(sessionId, write);
    const settle = (): void => {
      if (this.writing.get(sessionId) === write) this.writing.delete(sessionId);
    };
    // Only waits for the write; its failure goes to whoever called `ready`. One that failed is tried again by the next ready call.
    write.then(() => {
      settle();
    }, () => {
      settle();
      if (this.recording.get(sessionId) === write) this.recording.delete(sessionId);
    });
    return write;
  }

  /** Drops the records that need nothing and were already stored at the previous new session's ready. */
  private async dropUnneeded(newSessionId: string): Promise<void> {
    const seen = this.deps.seen;
    if (seen === undefined) return;
    const stored = (await seen.sessions()).filter((sessionId) => sessionId !== newSessionId);
    const referenced = await this.deps.referenced();
    for (const sessionId of stored) {
      const needed = this.held.isOpen(sessionId) || referenced.has(sessionId) || this.declaredSessions.has(sessionId);
      if (!needed && this.storedAtLastReady.has(sessionId)) await seen.forgetSession(sessionId);
    }
    this.storedAtLastReady = new Set(stored);
  }
}

/** Resolves once both have settled, and rejects with the first failure. */
async function bothSettled(first: Promise<void>, second: Promise<void>): Promise<void> {
  const outcomes = await Promise.allSettled([first, second]);
  const failed = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
  if (failed !== undefined) throw failed.reason;
}
