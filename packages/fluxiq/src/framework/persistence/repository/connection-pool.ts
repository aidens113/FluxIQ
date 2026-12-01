import { AsyncLocalStorage } from "node:async_hooks";
import { statSync } from "node:fs";
import type sqlite3 from "sqlite3";
import { enqueueDatabaseOperation } from "./operation-queue.ts";

/** How a repository opens, prepares and closes a connection to one database file. */
export type SQLiteConnector = {
  /** Opens a new connection; the file is created when absent. */
  open(): Promise<sqlite3.Database>;
  /** Readies a connection for this repository (pragmas, its table); run once per connection and `key`. */
  prepare(db: sqlite3.Database): Promise<void>;
  /** Names what `prepare` readies, so a connection shared by several tables readies each once. */
  key: string;
  close(db: sqlite3.Database): Promise<void>;
};

type Kept = { db: sqlite3.Database; identity: string; prepared: Set<string>; close(db: sqlite3.Database): Promise<void> };

/**
 * Keeps one connection per database file open between the operations of an
 * owner's unit of work, so a burst of reads and writes on one file opens it
 * once instead of once per operation (t435: a required run read its session 43
 * times, and each read opened, prepared and closed the database twice).
 *
 * - By default connections are kept only inside `keepWhile`. Outside it every
 *   operation opens and closes its own connection, exactly as without a pool,
 *   so code that removes or rewrites a database file after an operation is
 *   never blocked by a handle it cannot see.
 * - With `idleCloseMs`, a connection used outside `keepWhile` stays open that
 *   long after its operation, and the next operation on the file takes it
 *   (the project database pool's rule, `AutomationStudioProjectDatabasePool`):
 *   an owner whose operations come one at a time, such as a store a route
 *   calls several times per request, opens its file once per burst. Its owner
 *   calls `close` before removing the files; an idle timer never keeps the
 *   process alive.
 * - When the last `keepWhile` in the process ends, every kept connection is
 *   closed before it returns; `closeAll` does the same for an owner that is
 *   disposed (FluxIQ's close), and `close` also stops keeping from then on.
 * - Every use runs inside the file's operation queue (`./operation-queue.ts`),
 *   so a kept connection serves one operation at a time, as a fresh one did.
 * - A kept connection is used again only while the file is the one it opened
 *   (same device and inode); a file removed or replaced since is opened anew.
 * - An operation that fails closes its connection rather than keeping it, so
 *   no half-finished transaction or broken handle is ever handed on.
 *
 * Nothing but the handle is kept: every operation still reads and writes the
 * database itself.
 */
export class SQLiteConnectionPool {
  private readonly kept = new Map<string, Kept>();
  private readonly scope = new AsyncLocalStorage<true>();
  private keeping = 0;
  private readonly idleCloseMs: number;
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly idleCloses = new Set<Promise<void>>();
  private closed = false;

  constructor(options: { idleCloseMs?: number } = {}) {
    this.idleCloseMs = Math.max(0, Math.trunc(options.idleCloseMs ?? 0));
  }

  /** Runs `operation` with connections kept between its storage operations, all closed once no such unit of work is left. */
  async keepWhile<T>(operation: () => Promise<T>): Promise<T> {
    this.keeping += 1;
    try {
      return await this.scope.run(true, operation);
    } finally {
      this.keeping -= 1;
      if (this.keeping === 0) await this.closeAll();
    }
  }

  /** Runs `operation` on the file's kept connection, or a new one; call it from inside the file's operation queue. */
  async use<T>(filePath: string, connector: SQLiteConnector, operation: (db: sqlite3.Database) => Promise<T>): Promise<T> {
    const entry = await this.take(filePath) ?? await this.connect(filePath, connector);
    let result: T;
    try {
      if (!entry.prepared.has(connector.key)) {
        await connector.prepare(entry.db);
        entry.prepared.add(connector.key);
      }
      result = await operation(entry.db);
    } catch (error) {
      await entry.close(entry.db).catch(/* best-effort: the operation's own failure is the one reported */ () => undefined);
      throw error;
    }
    if (this.keeping > 0 && this.scope.getStore()) this.kept.set(filePath, entry);
    else if (this.idleCloseMs > 0 && !this.closed) this.keepIdle(filePath, entry);
    else await entry.close(entry.db);
    return result;
  }

  /** Closes every kept connection, each through its file's queue, and waits for any idle close already under way. */
  async closeAll(): Promise<void> {
    const files = [...this.kept.keys()];
    await Promise.all(files.map((filePath) => enqueueDatabaseOperation(filePath, async () => {
      const entry = await this.take(filePath);
      if (entry) await entry.close(entry.db);
    })));
    await Promise.allSettled([...this.idleCloses]);
  }

  /** Closes every kept connection and keeps none outside `keepWhile` from now on: the owner is done with its files. */
  async close(): Promise<void> {
    this.closed = true;
    await this.closeAll();
  }

  /** Keeps a connection used outside `keepWhile` for the idle grace, then closes it through its file's queue unless taken first. */
  private keepIdle(filePath: string, entry: Kept): void {
    this.kept.set(filePath, entry);
    const timer = setTimeout(() => {
      if (this.idleTimers.get(filePath) === timer) this.idleTimers.delete(filePath);
      const closing = enqueueDatabaseOperation(filePath, async () => {
        if (this.kept.get(filePath) !== entry) return;
        this.kept.delete(filePath);
        await entry.close(entry.db);
      });
      this.idleCloses.add(closing);
      // Nobody awaits an idle close; closeAll waits for it to settle, and a failed close leaves nothing kept.
      const settled = () => this.idleCloses.delete(closing);
      void closing.then(settled, settled);
    }, this.idleCloseMs);
    timer.unref?.();
    this.idleTimers.set(filePath, timer);
  }

  /** The file's kept connection, removed from the pool; one whose file was removed or replaced is closed instead. */
  private async take(filePath: string): Promise<Kept | undefined> {
    const timer = this.idleTimers.get(filePath);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.idleTimers.delete(filePath);
    }
    const entry = this.kept.get(filePath);
    if (!entry) return undefined;
    this.kept.delete(filePath);
    if (entry.identity === fileIdentity(filePath)) return entry;
    await entry.close(entry.db);
    return undefined;
  }

  private async connect(filePath: string, connector: SQLiteConnector): Promise<Kept> {
    const db = await connector.open();
    return { db, identity: fileIdentity(filePath), prepared: new Set(), close: connector.close };
  }
}

/** The file a connection was opened on: its device and inode, or `absent`. */
function fileIdentity(filePath: string): string {
  const info = statSync(filePath, { bigint: true, throwIfNoEntry: false });
  return info ? `${info.dev}:${info.ino}` : "absent";
}
