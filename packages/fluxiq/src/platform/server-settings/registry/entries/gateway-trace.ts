import { recordingsSetting } from "@fluxiq/contracts/settings";
import type { SettingDefinition } from "@fluxiq/contracts/settings";

/**
 * `server.gatewayTrace`: whether every build, trial and run is kept as a client gateway trace in
 * its project, for a test facility. Whether an attempt is recorded for its Flow is `recordings`,
 * whatever this says. Its schema is the settings' one boolean schema: this package has no schema
 * library of its own.
 */
export const serverGatewayTraceSetting: SettingDefinition<boolean> = {
  key: "server.gatewayTrace",
  schema: recordingsSetting.schema,
  default: false,
  description: "Keep a trace of everything a client and this server say to each other in every build and run, for testing. Off on a server people use.",
  kind: "server",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
