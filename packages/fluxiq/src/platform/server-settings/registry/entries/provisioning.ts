import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverStringListSchema, serverStringSchema } from "../schemas/index.ts";

const SERVER = { kind: "server", layers: ["default", "server"], merge: "replace", carrier: "none" } as const;

/** Private provisioning listener settings read when the server starts on the service profile. */
export const SERVER_PROVISIONING_SETTINGS: readonly SettingDefinition<unknown>[] = Object.freeze([
  {
    ...SERVER,
    key: "server.provisioning.tokenFile",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none (provisioning listener is off).",
    description: "Path to the file holding the private provisioning listener bearer token(s)."
  },
  {
    ...SERVER,
    key: "server.provisioning.listen",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none; required when server.provisioning.tokenFile is set.",
    description: "Private host:port address for the provisioning listener."
  },
  {
    ...SERVER,
    key: "server.provisioning.allowedCidrs",
    schema: serverStringListSchema(),
    default: undefined,
    derivedDefault: "loopback and private network ranges.",
    description: "CIDR ranges permitted to reach the provisioning listener."
  }
]);
