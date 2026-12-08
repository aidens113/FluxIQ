import type { IamAccessLevel } from "@fluxiq/contracts/iam";
import type { IamRouteRegistration } from "./route-registration.ts";

/**
 * One action the catalog declares before any route or endpoint answers it, so
 * policies and the simulator can name it while the feature that serves it is
 * still being built (hosted-platform I-IAM names). A route that later registers
 * the same action in `IAM_APP_ROUTE_ACTIONS` merges its route source into this
 * entry when its access level and destructive flag agree.
 *
 * - `permission`: the permission every caller needs, when the predefined
 *   policies should know it (as `IamRouteRegistration.permission`).
 * - `resourceTypes`: the FRN resource types the action acts on; absent, `["*"]`.
 */
export type IamDeclaredAction = {
  action: string;
  accessLevel: IamAccessLevel;
  destructive: boolean;
  description: string;
  permission?: IamRouteRegistration["permission"];
  resourceTypes?: readonly string[];
};
