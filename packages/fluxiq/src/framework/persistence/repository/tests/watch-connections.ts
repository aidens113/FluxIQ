import sqlite3 from "sqlite3";

/**
 * Counts the SQLite connections opened and closed through the driver from now until `restore`,
 * for tests that pin how a store keeps its connection (t1121). Every source opens through
 * `new sqlite3.Database(...)`, read from the module object at the call, so wrapping it there sees them.
 */
export function watchConnections(): { opened(): number; closed(): number; restore(): void } {
  const driver = sqlite3 as unknown as { Database: typeof sqlite3.Database };
  const original = driver.Database;
  let opened = 0;
  let closed = 0;
  driver.Database = new Proxy(original, {
    construct(target, args, newTarget) {
      opened += 1;
      const db = Reflect.construct(target, args, newTarget) as sqlite3.Database;
      const close = db.close.bind(db);
      db.close = ((callback?: (error: Error | null) => void) => {
        closed += 1;
        return close(callback);
      }) as typeof db.close;
      return db;
    }
  });
  return { opened: () => opened, closed: () => closed, restore: () => { driver.Database = original; } };
}
