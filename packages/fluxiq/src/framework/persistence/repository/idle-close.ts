/**
 * How long a store that owns its SQLite connections keeps one open after an operation, in case the
 * next one follows (`SQLiteConnectionPool`'s `idleCloseMs`). The same rule and value as the project
 * database pool's (`AUTOMATION_STUDIO_PROJECT_DATABASE_IDLE_CLOSE_MS`, t246): a second covers the gap
 * between the operations of one request and still closes a file nobody is using.
 *
 * Measured 2026-12-01 (t1121) on the commerce ledger's table, 30 transactions under load: 17.5 ms per
 * operation opening and closing its own connection, 3.5 to 6.6 ms on a kept one. An environment route
 * case made 21 to 31 such opens.
 */
export const SQLITE_STORE_IDLE_CLOSE_MS = 1_000;
