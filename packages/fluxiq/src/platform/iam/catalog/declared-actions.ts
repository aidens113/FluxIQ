import type { IamDeclaredAction } from "./declared-action.ts";

/**
 * The actions of the `environments`, `commerce`, `data` and `compute` services,
 * declared ahead of the routes that serve them (remote-viewer, commerce,
 * cloud-data and fleet add those later). `environments:View` and `data:Read`
 * need `programs.read`, so the read-only policy lists them.
 *
 * Compute acts on install-level resources (`frn:fluxiq:compute::...`, the
 * operator's or an install administrator's) and on a workspace's own
 * (bring your own compute); `iamComputeFrn` names both. `compute:ManageHosts`
 * and `compute:ManageCloudAccounts` are destructive: managing install hosts
 * reaches as far as the host keyring's custody, and a cloud account spends
 * that account's money. `compute:UsePool` is the grant a pool's owner gives
 * before an environment may be placed on a bring-your-own pool.
 */
export const IAM_DECLARED_ACTIONS: readonly IamDeclaredAction[] = Object.freeze([
  { action: "environments:View", accessLevel: "Read", destructive: false, permission: "programs.read", resourceTypes: ["environment"], description: "Watches one of the workspace's cloud browsers live, without controlling it." },
  { action: "environments:TakeControl", accessLevel: "Write", destructive: false, permission: "runtime.control", resourceTypes: ["environment"], description: "Takes control of one of the workspace's cloud browsers from a run, and hands it back." },
  { action: "commerce:ManageBilling", accessLevel: "Write", destructive: false, description: "Changes the workspace's plan, payment method and billing details." },
  { action: "commerce:ViewInvoices", accessLevel: "Read", destructive: false, description: "Reads the workspace's invoices and payment history." },
  { action: "commerce:SetSpendingLimit", accessLevel: "Write", destructive: false, description: "Sets the workspace's spending limit." },
  { action: "data:Read", accessLevel: "Read", destructive: false, permission: "programs.read", description: "Reads the data the workspace's runs stored, through the panel or the read API." },
  { action: "data:Export", accessLevel: "Read", destructive: false, description: "Exports the data the workspace's runs stored as CSV, JSON or NDJSON." },
  { action: "data:ManageConnections", accessLevel: "PermissionsManagement", destructive: false, description: "Creates, rotates and revokes the read-only database logins to the workspace's data." },
  { action: "compute:View", accessLevel: "Read", destructive: false, resourceTypes: ["install", "pool", "host", "cloud-account"], description: "Sees compute hosts, pools, demand and connected cloud accounts." },
  { action: "compute:ManageHosts", accessLevel: "PermissionsManagement", destructive: true, resourceTypes: ["install", "pool", "host"], description: "Creates enrolment tokens, and drains, updates, revokes and orders compute hosts and enrolled pools." },
  { action: "compute:ManageCloudAccounts", accessLevel: "PermissionsManagement", destructive: true, resourceTypes: ["install", "pool", "cloud-account"], description: "Connects or removes a cloud account Core may create machines in, which spends that account's money, and its provisioned pools." },
  { action: "compute:UsePool", accessLevel: "Write", destructive: false, resourceTypes: ["pool"], description: "Lets an environment be placed on this pool." }
]satisfies IamDeclaredAction[]);
