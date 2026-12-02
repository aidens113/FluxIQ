// Barrel for server connections (interface I-8, t1114): where a client connects, the
// credential it presents, and the settings it holds for every run. Browser-safe: zod
// and the platform's own `URL`, no Node built-in.
export * from "./client-settings.ts";
export * from "./parse-server-connection.ts";
export * from "./server-connection.ts";
export * from "./server-credential.ts";
