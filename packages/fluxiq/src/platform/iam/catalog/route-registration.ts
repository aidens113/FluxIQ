import type { IamAccessLevel } from "@fluxiq/contracts/iam";

/**
 * One panel app route whose action the catalog lists beside the program
 * endpoints: the route the web app's IAM table decides by this action (its
 * `APP_ROUTE_IAM_CONTRACTS` entry names the same action, method, path and
 * variant).
 *
 * - `variant`: which of several actions on one method and path this is (a
 *   catch-all route, such as the FluxNode API's, names its endpoint here), as
 *   the web app's table names it. Absent for a route with one action.
 * - `permission`: the permission every caller of the route needs, when the
 *   predefined policies should know it: a route registered with
 *   `programs.read` is in `ReadOnlyAccess`'s generated list beside the program
 *   endpoints that require it. Absent, the route is in no permission's list.
 */
export type IamRouteRegistration = {
  action: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  variant?: string;
  permission?: "programs.read" | "programs.write" | "runtime.control" | "flows.write";
  accessLevel: IamAccessLevel;
  destructive: boolean;
  description: string;
};
