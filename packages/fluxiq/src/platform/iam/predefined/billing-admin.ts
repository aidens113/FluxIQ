import { defineIamPredefinedPolicy } from "./define-predefined-policy.ts";
import { IAM_WORKSPACE_PATTERNS } from "./workspace-patterns.ts";

/**
 * `BillingAdmin`: the person who looks after the workspace's money and
 * nothing else. It allows `commerce:ManageBilling`, `commerce:ViewInvoices` and
 * `commerce:SetSpendingLimit`, and the two panel billing routes
 * (`iam:GetBillingStatus` reads the plan and open checkout, `iam:StartCheckout`
 * starts a payment), on the workspace's content and the workspace's own FRN.
 * It names no `studio`, `secrets`, `gateway`, `environments` or `data` action,
 * so a person holding only this policy reaches none of them; attach it beside
 * `FluxIQUserAccess` when the same person also works in the workspace.
 */
export const IAM_BILLING_ADMIN = defineIamPredefinedPolicy("BillingAdmin", "v1", [
  {
    Sid: "BillingAdministration",
    Effect: "Allow",
    Action: ["commerce:ManageBilling", "commerce:ViewInvoices", "commerce:SetSpendingLimit", "iam:GetBillingStatus", "iam:StartCheckout"],
    Resource: [IAM_WORKSPACE_PATTERNS.content, IAM_WORKSPACE_PATTERNS.workspace]
  }
]);
