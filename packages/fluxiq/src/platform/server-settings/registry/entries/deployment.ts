import { recordingsSetting } from "@fluxiq/contracts/settings";
import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverEnumSchema, serverIntSchema, serverStringSchema } from "../schemas/index.ts";

const SERVER = { kind: "server", layers: ["default", "server"], merge: "replace", carrier: "none" } as const;

/** Server deployment settings read at start: public origin, proxy trust, drain time, setup code file and log format. */
export const SERVER_DEPLOYMENT_SETTINGS: readonly SettingDefinition<unknown>[] = Object.freeze([
  {
    ...SERVER,
    key: "server.publicOrigin",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "http://127.0.0.1:<PORT> on local; required on self-hosted and service (https on service).",
    description: "Canonical http(s) origin this server is reached at."
  },
  {
    ...SERVER,
    key: "server.trustProxy",
    schema: recordingsSetting.schema,
    default: false,
    description: "Whether the server sits behind a reverse proxy whose forwarded client headers should be trusted."
  },
  {
    ...SERVER,
    key: "server.drainSeconds",
    schema: serverIntSchema(0),
    default: undefined,
    derivedDefault: "0 on local; 30 on self-hosted and service. 0 turns shutdown draining off.",
    description: "Seconds to wait for in-flight gateway sessions during shutdown before closing."
  },
  {
    ...SERVER,
    key: "server.setupCodeFile",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none.",
    description: "File path where a hosted first-run setup code is written."
  },
  {
    ...SERVER,
    key: "server.logFormat",
    schema: serverEnumSchema(["text", "json"]),
    default: undefined,
    derivedDefault: "text on local; json on self-hosted and service.",
    description: "Format of server log output."
  }
]);
