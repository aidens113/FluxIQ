import type { IamRouteRegistration } from "./route-registration.ts";

const FLUXNODE_PATH = "/api/fluxnode/v1/[...path]";

/**
 * One endpoint of the FluxNode API's one catch-all route, named by its endpoint (the variant). Every caller needs
 * the same permission for it (the panel's sign-in, a paired client and an API key), and a `programs.read` one is in
 * the read-only policy. Each acts on the workspace: whose run it is, is the FluxNode service's own check.
 */
function fluxNodeRoute(method: "GET" | "POST", variant: string, action: string, permission: NonNullable<IamRouteRegistration["permission"]>, description: string): IamRouteRegistration {
  const accessLevel = permission !== "programs.read" ? "Write" : action.startsWith("studio:List") ? "List" : "Read";
  return { action, method, path: FLUXNODE_PATH, variant, permission, accessLevel, destructive: false, description };
}

/**
 * The FluxNode API's actions (t1114 B5, B12, B13): registering a FluxNode, starting, listing, reading and following
 * one's own runs and what they did, answering, stopping and taking over a run, and exporting or importing a Flow.
 */
const FLUXNODE_ROUTE_ACTIONS: readonly IamRouteRegistration[] = [
  fluxNodeRoute("POST", "specs", "studio:CreateFluxNodeSpec", "flows.write", "Registers a FluxNode declaration in the workspace, as the person calling."),
  fluxNodeRoute("POST", "runs", "studio:CreateFluxNodeRun", "runtime.control", "Starts a FluxNode run, or carries one on, as the person calling, paid by their own model key."),
  fluxNodeRoute("GET", "runs", "studio:ListFluxNodeRuns", "programs.read", "Lists the FluxNode runs the person calling started."),
  fluxNodeRoute("GET", "run", "studio:GetFluxNodeRun", "programs.read", "Reads the state and result of one FluxNode run the person calling started."),
  fluxNodeRoute("GET", "runEvents", "studio:FollowFluxNodeRun", "programs.read", "Follows the events of one FluxNode run the person calling started, as they happen."),
  fluxNodeRoute("GET", "runEvidence", "studio:GetFluxNodeRunEvidence", "programs.read", "Reads what one FluxNode run the person calling started did: its events, each attempt's steps, actions, recovery and datasets."),
  fluxNodeRoute("POST", "runAnswers", "studio:AnswerFluxNodeRun", "runtime.control", "Answers a question one FluxNode run the person calling started is waiting on."),
  fluxNodeRoute("POST", "runStop", "studio:StopFluxNodeRun", "runtime.control", "Stops one FluxNode run the person calling started."),
  fluxNodeRoute("POST", "runControl", "studio:ControlFluxNodeRun", "runtime.control", "Takes over, or hands back, one FluxNode run the person calling started."),
  fluxNodeRoute("POST", "fluxNodeExport", "studio:ExportFluxNodeFlow", "flows.write", "Exports the Flow a FluxNode learned, and pins it when asked."),
  fluxNodeRoute("POST", "flowExport", "studio:ExportFluxNodeFlowById", "flows.write", "Exports an existing Flow of a home project by its id, whether or not any FluxNode runs it yet."),
  fluxNodeRoute("POST", "flowImport", "studio:ImportFluxNodeFlow", "flows.write", "Imports an exported Flow under a FluxNode name, so that FluxNode's next run replays it.")
];

/**
 * The app route actions registered in the catalog, so the policy editor and
 * the simulator know them. The web app's route IAM table checks that each is
 * the action its route is decided by, variant and permission included.
 */
export const IAM_APP_ROUTE_ACTIONS: readonly IamRouteRegistration[] = Object.freeze([
  ...FLUXNODE_ROUTE_ACTIONS,
  {
    action: "commerce:ViewInvoices",
    method: "GET",
    path: "/api/platform/v1/commerce/checkout",
    accessLevel: "Read",
    destructive: false,
    description: "Reads the workspace's hosted plans and billing: its state, cloud browsers, seats and open checkout."
  },
  {
    action: "commerce:ManageBilling",
    method: "POST",
    path: "/api/platform/v1/commerce/checkout",
    accessLevel: "Write",
    destructive: false,
    description: "Starts a payment checkout of one configured hosted plan for the workspace's paying account."
  },
  {
    action: "commerce:ViewInvoices",
    method: "GET",
    path: "/api/platform/v1/commerce/billing",
    accessLevel: "Read",
    destructive: false,
    description: "Reads the workspace's billing overview: its state, plan, seats and metered usage this period."
  },
  {
    action: "commerce:ViewInvoices",
    method: "GET",
    path: "/api/platform/v1/commerce/invoices",
    accessLevel: "Read",
    destructive: false,
    description: "Lists the invoices of the workspace's paying account."
  },
  {
    action: "commerce:ManageBilling",
    method: "POST",
    path: "/api/platform/v1/commerce/portal",
    accessLevel: "Write",
    destructive: false,
    description: "Opens the payment provider's customer portal for the workspace's paying account."
  },
  {
    action: "commerce:ViewInvoices",
    method: "GET",
    path: "/api/platform/v1/commerce/usage",
    accessLevel: "Read",
    destructive: false,
    description: "Reads the workspace's estimated model cost per project, Flow and run, and usage by team."
  },
  {
    action: "commerce:SetSpendingLimit",
    method: "GET",
    path: "/api/platform/v1/commerce/spending",
    accessLevel: "Read",
    destructive: false,
    description: "Lists the spending limits on the workspace's company model keys."
  },
  {
    action: "commerce:SetSpendingLimit",
    method: "PUT",
    path: "/api/platform/v1/commerce/spending",
    accessLevel: "Write",
    destructive: false,
    description: "Sets a monthly spending limit on a company model key for a team or a person."
  },
  {
    action: "commerce:SetSpendingLimit",
    method: "DELETE",
    path: "/api/platform/v1/commerce/spending",
    accessLevel: "Write",
    destructive: true,
    description: "Removes a spending limit on a company model key."
  },
  {
    action: "iam:ListEnvironments",
    method: "GET",
    path: "/api/platform/v1/environments",
    accessLevel: "List",
    destructive: false,
    description: "Lists the workspace's dedicated browser environments and their states."
  },
  {
    action: "iam:CreateEnvironment",
    method: "POST",
    path: "/api/platform/v1/environments",
    accessLevel: "Write",
    destructive: false,
    description: "Creates and starts a dedicated browser environment, admitted only by the paying account's plan."
  },
  {
    action: "iam:StartEnvironment",
    method: "POST",
    path: "/api/platform/v1/environments/[environmentId]/start",
    accessLevel: "Write",
    destructive: false,
    description: "Starts one of the workspace's stopped dedicated browser environments, admitted by the paying account's plan."
  },
  {
    action: "iam:StopEnvironment",
    method: "POST",
    path: "/api/platform/v1/environments/[environmentId]/stop",
    accessLevel: "Write",
    destructive: false,
    description: "Stops one of the workspace's dedicated browser environments, keeping its browser profile."
  },
  {
    action: "iam:DeleteEnvironment",
    method: "DELETE",
    path: "/api/platform/v1/environments/[environmentId]",
    accessLevel: "Write",
    destructive: true,
    description: "Deletes one of the workspace's dedicated browser environments, its browser profile and its client's trust."
  },
  {
    action: "studio:GetSettings",
    method: "GET",
    path: "/api/panel/settings",
    variant: "behaviour",
    permission: "programs.read",
    accessLevel: "Read",
    destructive: false,
    description: "Reads the workspace's and project's behaviour settings and where each effective value comes from."
  },
  {
    action: "iam:GetAccessSettings",
    method: "GET",
    path: "/api/panel/settings",
    variant: "access",
    accessLevel: "Read",
    destructive: false,
    description: "Reads the workspace's and project's access settings and read-only server settings."
  },
  {
    action: "studio:SetWorkspaceSettings",
    method: "PUT",
    path: "/api/panel/settings",
    variant: "behaviour-workspace",
    permission: "programs.write",
    accessLevel: "Write",
    destructive: false,
    description: "Sets or clears behaviour settings for the workspace."
  },
  {
    action: "studio:SetProjectSettings",
    method: "PUT",
    path: "/api/panel/settings",
    variant: "behaviour-project",
    permission: "flows.write",
    accessLevel: "Write",
    destructive: false,
    description: "Sets or clears behaviour settings for one project."
  },
  {
    action: "iam:SetWorkspaceAccessSettings",
    method: "PUT",
    path: "/api/panel/settings",
    variant: "access-workspace",
    accessLevel: "Write",
    destructive: false,
    description: "Sets or clears access settings for the workspace."
  },
  {
    action: "iam:SetProjectAccessSettings",
    method: "PUT",
    path: "/api/panel/settings",
    variant: "access-project",
    accessLevel: "Write",
    destructive: false,
    description: "Sets or clears access settings for one project."
  }
] satisfies IamRouteRegistration[]);
