import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** The values of `server.signup`. */
type SignupMode = "off" | "open";

/** `server.signup`: whether Core's own sign-up page is open; honoured only on the `service` profile. */
export const serverSignupSetting: SettingDefinition<SignupMode> = {
  key: "server.signup",
  schema: z.enum(["off", "open"]),
  default: "off",
  description: "Whether people can sign themselves up (open) or not (off). Only the multi-tenant service profile honours open.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
