import { z } from "zod";
import type { SettingDefinition } from "../../definition.ts";

/** `iam.policies`: a pointer. Who may do what is a set of IAM policy records, not a value. */
export const iamPoliciesSetting: SettingDefinition<never> = {
  key: "iam.policies",
  schema: z.never(),
  default: undefined,
  derivedDefault: "The workspace's built-in roles.",
  description: "Who may do what in a workspace. Kept as IAM policies and changed in the panel, never as a value.",
  kind: "access",
  layers: ["default", "workspace"],
  merge: "replace",
  carrier: "none",
  record: "identity and access (IAM policies)"
};
