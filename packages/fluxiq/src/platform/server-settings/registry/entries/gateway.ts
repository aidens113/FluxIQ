import { recordingsSetting } from "@fluxiq/contracts/settings";
import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverIntSchema, serverStringListSchema, serverStringSchema } from "../schemas/index.ts";

const SERVER = { kind: "server", layers: ["default", "server"], merge: "replace", carrier: "none" } as const;

/** Client gateway transport and rate-limit settings read when the server starts. */
export const SERVER_GATEWAY_SETTINGS: readonly SettingDefinition<unknown>[] = Object.freeze([
  {
    ...SERVER,
    key: "server.gateway.enabled",
    schema: recordingsSetting.schema,
    default: true,
    description: "Whether the server opens the client gateway listener."
  },
  {
    ...SERVER,
    key: "server.gateway.host",
    schema: serverStringSchema(),
    default: "127.0.0.1",
    description: "Network interface address the client gateway listens on."
  },
  {
    ...SERVER,
    key: "server.gateway.port",
    schema: serverIntSchema(1, 65535),
    default: 4777,
    description: "TCP port the client gateway listens on."
  },
  {
    ...SERVER,
    key: "server.gateway.path",
    schema: serverStringSchema(),
    default: "/client",
    description: "Socket path clients connect to on the gateway."
  },
  {
    ...SERVER,
    key: "server.gateway.publicUrl",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "derived from server.gateway.host, port and path on local, or server.publicOrigin on hosted profiles.",
    description: "Override WebSocket address advertised to clients."
  },
  {
    ...SERVER,
    key: "server.gateway.allowedOrigins",
    schema: serverStringListSchema(),
    default: undefined,
    derivedDefault: "none (same origin only).",
    description: "Additional origins admitted by the client gateway."
  },
  {
    ...SERVER,
    key: "server.gateway.limits.maxFrameBytes",
    schema: serverIntSchema(1),
    default: undefined,
    derivedDefault: "268435456 on local; 16777216 on self-hosted and service.",
    description: "Largest incoming frame in bytes accepted by the client gateway."
  },
  {
    ...SERVER,
    key: "server.gateway.limits.helloDeadlineMs",
    schema: serverIntSchema(0),
    default: undefined,
    derivedDefault: "0 (off) on local; 10000 on self-hosted and service.",
    description: "Milliseconds a new socket has to complete its handshake; 0 turns the deadline off."
  },
  {
    ...SERVER,
    key: "server.gateway.limits.messagesPerSecond",
    schema: serverIntSchema(0),
    default: undefined,
    derivedDefault: "0 (off) on local; 50 on self-hosted and service.",
    description: "Sustained message rate per client socket; 0 turns the limit off."
  },
  {
    ...SERVER,
    key: "server.gateway.limits.messageBurst",
    schema: serverIntSchema(0),
    default: undefined,
    derivedDefault: "0 (off) on local; 200 on self-hosted and service.",
    description: "Burst allowance per client socket; 0 turns the limit off."
  },
  {
    ...SERVER,
    key: "server.gateway.limits.pendingPairingsPerAddress",
    schema: serverIntSchema(0),
    default: undefined,
    derivedDefault: "0 (off) on local; 5 on self-hosted and service.",
    description: "Maximum open pairing requests from one client address; 0 turns the limit off."
  },
  {
    ...SERVER,
    key: "server.gateway.limits.pendingPairingsTotal",
    schema: serverIntSchema(1),
    default: 1000,
    description: "Maximum total open pairing requests across all addresses."
  }
]);
