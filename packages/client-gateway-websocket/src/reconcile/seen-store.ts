// The command ids a client has received, kept in the same storage area as the
// in-flight records (Core C8), so a restarted client still knows a command
// reached it after the command's record was cleared.
//
// It is what keeps the answer to Core's "what became of command X?" honest: a
// client that lost the result it sent must answer `unknown`, never `not_seen`,
// because `not_seen` lets Core make the act again. One key per id
// (`<keyPrefix><commandId>`), holding when it arrived and whether its act can
// make a lasting change; never a value the command carried.
//
// An id is kept until Core retires it (`server.retire_commands`), and for no
// other reason is it let go: no count and no age. A store kept by an older
// build holds a bare arrival time; it is read as an id received whose act may
// be lasting.

import type { ClientGatewayStorageArea } from "../storage-area/index.ts";

/** What is kept of a command id received. `committing` is absent when it was not recorded. */
export type ClientGatewaySeenCommand = { at: number; committing?: boolean };

export type ClientGatewaySeenCommandStoreOptions = {
  /** The prefix each id's key is stored under (default `fluxiq.commandSeen.`). */
  readonly keyPrefix?: string;
};

export class ClientGatewaySeenCommandStore {
  private readonly keyPrefix: string;

  constructor(private readonly area: ClientGatewayStorageArea, options: ClientGatewaySeenCommandStoreOptions = {}) {
    this.keyPrefix = options.keyPrefix ?? "fluxiq.commandSeen.";
  }

  /** Remembers that a command reached this client, and whether its act can make a lasting change. */
  async mark(commandId: string, at: number, committing?: boolean): Promise<void> {
    await this.area.set({ [this.keyPrefix + commandId]: committing === undefined ? { at } : { at, committing } });
  }

  async read(commandId: string): Promise<ClientGatewaySeenCommand | undefined> {
    return storedSeen((await this.area.get(null))[this.keyPrefix + commandId]);
  }

  async has(commandId: string): Promise<boolean> {
    return (await this.read(commandId)) !== undefined;
  }

  /** Forgets a command id Core retired. */
  async forget(commandId: string): Promise<void> {
    await this.area.remove(this.keyPrefix + commandId);
  }
}

function storedSeen(value: unknown): ClientGatewaySeenCommand | undefined {
  if (typeof value === "number") return { at: value };
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { at, committing } = value as Record<string, unknown>;
  if (typeof at !== "number") return undefined;
  return typeof committing === "boolean" ? { at, committing } : { at };
}
