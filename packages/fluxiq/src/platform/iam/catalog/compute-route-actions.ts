import type { IamRouteRegistration } from "./route-registration.ts";

const HOSTS = "/api/platform/v1/compute/hosts";
const TOKENS = "/api/platform/v1/compute/enrolment-tokens";
const POOLS = "/api/platform/v1/compute/pools";
const ACCOUNTS = "/api/platform/v1/compute/cloud-accounts";

function route(method: IamRouteRegistration["method"], path: string, action: string, accessLevel: IamRouteRegistration["accessLevel"], description: string, options: { variant?: string; destructive?: boolean } = {}): IamRouteRegistration {
  return { action, method, path, ...(options.variant === undefined ? {} : { variant: options.variant }), accessLevel, destructive: options.destructive === true, description };
}

/**
 * The compute management routes (Settings, Compute). They are decided under `platform`, which the service guardrail
 * leaves to operators, because a compute host holds every workspace's cloud browsers and their saved profiles.
 * The three groups the fleet design names map onto them: viewing (`compute:View`: the lists, the demand and a
 * host's activity), managing hosts (`compute:ManageHosts`: hosts, enrolment tokens and enrolled pools) and
 * managing cloud accounts (`compute:ManageCloudAccounts`: accounts and provisioned pools). The agent routes
 * (challenge, agent-image, enrol, credential) prove themselves by token or key and are not here.
 */
export const COMPUTE_ROUTE_ACTIONS: readonly IamRouteRegistration[] = Object.freeze([
  route("GET", HOSTS, "platform:ListComputeHosts", "List", "Lists the compute hosts: their state, resources and cloud browsers (compute:View)."),
  route("GET", `${HOSTS}/[hostId]/activity`, "platform:ListComputeHostActivity", "List", "Lists what was sent to one compute host and what the reconciler repaired on it (compute:View)."),
  route("POST", `${HOSTS}/[hostId]/drain`, "platform:DrainComputeHost", "Write", "Stops new cloud browsers starting on a compute host, or lets them start again (compute:ManageHosts)."),
  route("POST", `${HOSTS}/[hostId]/update`, "platform:UpdateComputeHost", "Write", "Asks a compute host to update its agent (compute:ManageHosts)."),
  route("POST", `${HOSTS}/[hostId]/confirm`, "platform:ConfirmComputeHost", "Write", "Confirms how much memory, CPU and disk an enrolled compute host may use (compute:ManageHosts)."),
  route("DELETE", `${HOSTS}/[hostId]`, "platform:RemoveComputeHost", "Write", "Removes a compute host and ends its credential at once (compute:ManageHosts).", { destructive: true }),
  route("GET", TOKENS, "platform:ListComputeTokens", "List", "Lists compute host enrolment tokens without their values (compute:ManageHosts)."),
  route("POST", TOKENS, "platform:CreateComputeToken", "Write", "Makes a compute host enrolment token, shown once (compute:ManageHosts)."),
  route("DELETE", `${TOKENS}/[tokenId]`, "platform:RevokeComputeToken", "Write", "Revokes a compute host enrolment token (compute:ManageHosts).", { destructive: true }),
  route("GET", POOLS, "platform:ListComputePools", "List", "Lists the compute pools, including those from the server file (compute:View)."),
  route("PUT", POOLS, "platform:SaveEnrolledComputePool", "Write", "Creates or changes a pool of enrolled compute hosts (compute:ManageHosts).", { variant: "enrolled" }),
  route("PUT", POOLS, "platform:SaveProvisionedComputePool", "Write", "Creates or changes a pool whose machines Core makes in a cloud account (compute:ManageCloudAccounts).", { variant: "provisioned" }),
  route("DELETE", `${POOLS}/[poolId]`, "platform:DeleteEnrolledComputePool", "Write", "Deletes a pool of enrolled compute hosts that holds none (compute:ManageHosts).", { variant: "enrolled", destructive: true }),
  route("DELETE", `${POOLS}/[poolId]`, "platform:DeleteProvisionedComputePool", "Write", "Deletes a provisioned compute pool that holds no machines (compute:ManageCloudAccounts).", { variant: "provisioned", destructive: true }),
  route("GET", "/api/platform/v1/compute/demand", "platform:GetComputeDemand", "Read", "Reads how much compute is wanted and how many more hosts would run everything without waiting (compute:View)."),
  route("GET", ACCOUNTS, "platform:ListComputeCloudAccounts", "List", "Lists the connected cloud accounts without any secret (compute:View)."),
  route("POST", ACCOUNTS, "platform:ConnectComputeCloudAccount", "Write", "Starts connecting a cloud account to make compute hosts in (compute:ManageCloudAccounts)."),
  route("POST", `${ACCOUNTS}/[cloudAccountId]/verify`, "platform:VerifyComputeCloudAccount", "Write", "Checks that Core can use a connected cloud account (compute:ManageCloudAccounts)."),
  route("GET", `${ACCOUNTS}/[cloudAccountId]/machine-types`, "platform:ListComputeMachineTypes", "List", "Lists the machine types a cloud account offers in one region (compute:ManageCloudAccounts)."),
  route("DELETE", `${ACCOUNTS}/[cloudAccountId]`, "platform:DeleteComputeCloudAccount", "Write", "Removes a connected cloud account that no pool uses (compute:ManageCloudAccounts).", { destructive: true })
] satisfies IamRouteRegistration[]);
