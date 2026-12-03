// Barrel for the server's settings (settings plan, E3): the self-host settings file
// (`fluxiq.settings.json`) that gives a server its global values, how a host finds and loads it,
// its JSON Schema, and the registry of the settings only a server reads (`server.*`).
export * from "./file/index.ts";
export * from "./registry/index.ts";
export * from "./schema/index.ts";
export { resolveServerSettings } from "./resolve.ts";
