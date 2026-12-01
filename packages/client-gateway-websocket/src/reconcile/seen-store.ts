// What a client has received, kept in the same storage area as the in-flight
// records (Core C8): the command ids, and the sessions it held. A restarted
// worker still knows a command reached it after the command's record was
// cleared, and how far back what it keeps reaches.
//
// It is what keeps the answer to Core's "what became of command X?" honest: a
// client that lost the result it sent must answer `unknown`, never `not_seen`,
// because `not_seen` lets Core make the act again. One key per id
// (`<keyPrefix><commandId>`), holding when it arrived, whether its act can
// make a lasting change and the session it came on; never a value the command
// carried.
//
// One key per session held (`<sessionKeyPrefix><sessionId>`). A session record
// is what lets the client vouch that a command sent on that session never
// reached it: every id received on it is marked in this same area, so an id
// with no mark was never received. An area that was emptied, or is new, holds
// no record of an earlier session, so it vouches for nothing before.
//
// An id is kept until Core retires it (`server.retire_commands`) or declares
// it will never ask about it (`server.outstanding_commands`), and for no other
// reason is it let go: no count and no age. A store kept by an older build
// holds a bare arrival time, or no session; it is read as an id received whose
// act may be lasting, on a session unknown.

import type { ClientGatewayStorageArea } from "../storage-area/index.ts";

/** What is kept of a command id received. `committing` and `sessionId` are absent when they were not recorded. */
export type ClientGatewaySeenCommand = { at: number; committing?: boolean; sessionId?: string };

export type ClientGatewaySeenCommandStoreOptions = {
  /** The prefix each id's key is stored under (default `fluxiq.commandSeen.`). */
  readonly keyPrefix?: string;
  /** The prefix each session record's key is stored under (default `fluxiq.sessionHeld.`). Neither prefix may begin with the other. */
  readonly sessionKeyPrefix?: string;
};

export class ClientGatewaySeenCommandStore {
  private readonly keyPrefix: string;
  private readonly sessionKeyPrefix: string;

  constructor(private readonly area: ClientGatewayStorageArea, options: ClientGatewaySeenCommandStoreOptions = {}) {
    this.keyPrefix = options.keyPrefix ?? "fluxiq.commandSeen.";
    this.sessionKeyPrefix = options.sessionKeyPrefix ?? "fluxiq.sessionHeld.";
  }

  /** Remembers that a command reached this client, whether its act can make a lasting change, and the session it came on. */
  async mark(commandId: string, at: number, committing?: boolean, sessionId?: string): Promise<void> {
    const value: ClientGatewaySeenCommand = { at };
    if (committing !== undefined) value.committing = committing;
    if (sessionId !== undefined) value.sessionId = sessionId;
    await this.area.set({ [this.keyPrefix + commandId]: value });
  }

  async read(commandId: string): Promise<ClientGatewaySeenCommand | undefined> {
    return storedSeen((await this.area.get(null))[this.keyPrefix + commandId]);
  }

  async has(commandId: string): Promise<boolean> {
    return (await this.read(commandId)) !== undefined;
  }

  /** Every id kept, with what is kept of it. A value under the prefix that is not one is left where it is. */
  async all(): Promise<Array<ClientGatewaySeenCommand & { commandId: string }>> {
    const kept: Array<ClientGatewaySeenCommand & { commandId: string }> = [];
    for (const [key, value] of Object.entries(await this.area.get(null))) {
      if (!key.startsWith(this.keyPrefix)) continue;
      const seen = storedSeen(value);
      if (seen !== undefined) kept.push({ commandId: key.slice(this.keyPrefix.length), ...seen });
    }
    return kept;
  }

  /** Forgets a command id Core retired, or declared it will never ask about. */
  async forget(commandId: string): Promise<void> {
    await this.area.remove(this.keyPrefix + commandId);
  }

  /** Records a session this client holds. */
  async markSession(sessionId: string, at: number): Promise<void> {
    await this.area.set({ [this.sessionKeyPrefix + sessionId]: { at } });
  }

  /** Whether this area recorded the session: then every command received on it is marked here. */
  async hasSession(sessionId: string): Promise<boolean> {
    return (await this.area.get(null))[this.sessionKeyPrefix + sessionId] !== undefined;
  }

  /** Every session this area recorded. */
  async sessions(): Promise<string[]> {
    return Object.keys(await this.area.get(null))
      .filter((key) => key.startsWith(this.sessionKeyPrefix))
      .map((key) => key.slice(this.sessionKeyPrefix.length));
  }

  /** Forgets a session record: what this area keeps no longer vouches for that session. */
  async forgetSession(sessionId: string): Promise<void> {
    await this.area.remove(this.sessionKeyPrefix + sessionId);
  }
}

function storedSeen(value: unknown): ClientGatewaySeenCommand | undefined {
  if (typeof value === "number") return { at: value };
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { at, committing, sessionId } = value as Record<string, unknown>;
  if (typeof at !== "number") return undefined;
  const seen: ClientGatewaySeenCommand = { at };
  if (typeof committing === "boolean") seen.committing = committing;
  if (typeof sessionId === "string") seen.sessionId = sessionId;
  return seen;
}
