import { z } from "zod";
import { FLUXIQ_PROFILES, type FluxIQProfile } from "../../../../platform/index.ts";
import type { SettingDefinition } from "../../../definition.ts";

/** `server.profile`: the deployment profile; see `FLUXIQ_PROFILES`. */
export const serverProfileSetting: SettingDefinition<FluxIQProfile> = {
  key: "server.profile",
  schema: z.enum(FLUXIQ_PROFILES),
  default: "local",
  description: "How this server is deployed: local (one person on their own machine), self-hosted, or service (multi-tenant).",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
