import type { AppRouteIamContract, AppRouteMethod } from "./types";

// The compute management routes (Settings, Compute; fleet design section 10). A signed-in panel caller only:
// the agent routes (challenge, agent-image, enrol, credential) prove themselves by token or key and are not here,
// and a request carrying an API key is refused by the route (I-AUTH-PRECEDENCE: a key decides alone, and these
// routes accept none). Each acts on the workspace the session works in and is decided under `platform`, which the
// service guardrail leaves to operators. A pool is enrolled (managing hosts) or provisioned (managing cloud
// accounts); the route claims which, and refuses a pool of the other kind.

const HOSTS = "/api/platform/v1/compute/hosts";
const TOKENS = "/api/platform/v1/compute/enrolment-tokens";
const POOLS = "/api/platform/v1/compute/pools";
const ACCOUNTS = "/api/platform/v1/compute/cloud-accounts";

const workspace = { from: "the workspace", of: () => ({ kind: "workspace" as const }) };

function route(method: AppRouteMethod, path: string, action: string, variant?: string): AppRouteIamContract {
  return { path, method, ...(variant === undefined ? {} : { variant }), action, callers: { panel: "none" }, resource: workspace };
}

export const COMPUTE_ROUTE_IAM_CONTRACTS: readonly AppRouteIamContract[] = Object.freeze([
  route("GET", HOSTS, "platform:ListComputeHosts"),
  route("GET", `${HOSTS}/[hostId]/activity`, "platform:ListComputeHostActivity"),
  route("POST", `${HOSTS}/[hostId]/drain`, "platform:DrainComputeHost"),
  route("POST", `${HOSTS}/[hostId]/update`, "platform:UpdateComputeHost"),
  route("POST", `${HOSTS}/[hostId]/confirm`, "platform:ConfirmComputeHost"),
  route("DELETE", `${HOSTS}/[hostId]`, "platform:RemoveComputeHost"),
  route("GET", TOKENS, "platform:ListComputeTokens"),
  route("POST", TOKENS, "platform:CreateComputeToken"),
  route("DELETE", `${TOKENS}/[tokenId]`, "platform:RevokeComputeToken"),
  route("GET", POOLS, "platform:ListComputePools"),
  route("PUT", POOLS, "platform:SaveEnrolledComputePool", "enrolled"),
  route("PUT", POOLS, "platform:SaveProvisionedComputePool", "provisioned"),
  route("DELETE", `${POOLS}/[poolId]`, "platform:DeleteEnrolledComputePool", "enrolled"),
  route("DELETE", `${POOLS}/[poolId]`, "platform:DeleteProvisionedComputePool", "provisioned"),
  route("GET", "/api/platform/v1/compute/demand", "platform:GetComputeDemand"),
  route("GET", ACCOUNTS, "platform:ListComputeCloudAccounts"),
  route("POST", ACCOUNTS, "platform:ConnectComputeCloudAccount"),
  route("POST", `${ACCOUNTS}/[cloudAccountId]/verify`, "platform:VerifyComputeCloudAccount"),
  route("GET", `${ACCOUNTS}/[cloudAccountId]/machine-types`, "platform:ListComputeMachineTypes"),
  route("DELETE", `${ACCOUNTS}/[cloudAccountId]`, "platform:DeleteComputeCloudAccount")
] satisfies AppRouteIamContract[]);
