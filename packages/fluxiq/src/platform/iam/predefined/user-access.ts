import { defineIamPredefinedPolicy } from "./define-predefined-policy.ts";
import { IAM_OWN_MODEL_KEY_ACTIONS } from "./own-model-key-actions.ts";
import { IAM_USER_WORKSPACE_SETTING_READS } from "./user-workspace-setting-reads.ts";
import { IAM_WORKSPACE_PATTERNS } from "./workspace-patterns.ts";

// The list endpoints across the workspace whose registration declares a
// `list` filter: the registry keeps only the items the caller may read, so
// allowing the call shows a user their own items and nothing else. Named one
// by one, never `List*`: an unfiltered list on the workspace (every client
// session, every recording) would show a user other users' data. A registry
// test fails when a declared filtered workspace list is missing here, and
// another when a user reaches any unfiltered one (programs/_shared/tests).
const FILTERED_WORKSPACE_LISTS: readonly string[] = ["studio:ListConversations", "studio:ListRecentFlowRuns", "studio:ListWorkspaceFlowSummaries", "studio:Projects", "secrets:Snapshot"];

// The panel assistant's endpoints a person needs for their own chats in the
// dock: list, read, open, rename and delete their threads, read a turn's
// attachment, send a message, and answer the assistant's Allow card. Named one
// by one, never `*Panel*`. Each registration
// declares `endpointResource.selfUser()` and the handler looks only in the
// caller's own panel database, so another person's thread answers as a missing
// one. An attachment that is a project's record is decided again on that
// project (`OwnData`). Not `studio:SetPanelAssistantAllowance`: the allowance
// is one record for the whole workspace (Secret Keys' model settings, beside
// the workspace's assistant key), so setting it changes what every person's
// messages may spend. A test of the panel endpoints fails when one is neither
// here nor named as withheld (programs/automation-studio/api/panel-assistant/tests).
// Reading the allowance, `studio:GetPanelAssistantAllowance`, is not here: its
// endpoint declares the workspace, where `IAM_USER_WORKSPACE_SETTING_READS`
// grants it.
const OWN_PANEL_ASSISTANT: readonly string[] = [
  "studio:ListPanelThreads",
  "studio:GetPanelThread",
  "studio:GetPanelThreadAttachment",
  "studio:OpenPanelThread",
  "studio:RenamePanelThread",
  "studio:DeletePanelThread",
  "studio:SendPanelMessage",
  "studio:AnswerPanelAsk"
];

// A person's FluxNode runs (t1114 B12): list, read, follow, read what a run
// did (its evidence), answer, stop, take over or hand back, and export a
// Flow, each decided on the workspace FRN
// (the FluxNode API names no project: a run's home is chosen by the service).
// Granting them on the workspace reaches no one else's run, because the
// FluxNode service itself answers a person only about runs that person
// started: another person's run is `unknown_run`, and its list holds only the
// caller's own (`framework/automation-service/service/fluxnode/`). Starting a
// run and registering a FluxNode are `studio:Create*`, under `WorkspaceCreate`.
const OWN_FLUXNODE_RUNS: readonly string[] = [
  "studio:ListFluxNodeRuns",
  "studio:GetFluxNodeRun",
  "studio:FollowFluxNodeRun",
  "studio:GetFluxNodeRunEvidence",
  "studio:AnswerFluxNodeRun",
  "studio:StopFluxNodeRun",
  "studio:ControlFluxNodeRun",
  "studio:ExportFluxNodeFlow",
  "studio:ExportFluxNodeFlowById"
];

/**
 * `FluxIQUserAccess`: the own-data rule. What a user reaches is what they
 * own, plus creating and listing in the workspace, plus managing their own
 * credentials.
 *
 * - `OwnData`: `studio:*`, `secrets:*` and `gateway:*` on those services'
 *   resources in the workspace whose `fluxiq:ResourceOwner` is the caller.
 *   `StringEquals` fails on a missing key, so a resource with no recorded
 *   owner is never reached through this statement. Children (flows, runs,
 *   datasets) carry their project's owner; keys their creator; browsers their
 *   user (plan, Ownership).
 *   It also grants `data:Read` and `data:Export` on the `data` service's
 *   resources under the same owner condition, so a person reads and exports
 *   only data they own; `data:ManageConnections` (the read-only database
 *   logins) is never granted.
 * - `WorkspaceCreate`: `Create*` of the same services on the workspace FRN,
 *   where a top-level create evaluates (the registry records the creator as
 *   the new resource's owner). A list inside a project evaluates on the
 *   project, under `OwnData`.
 * - `WorkspaceFilteredLists`: the workspace-wide list endpoints whose
 *   registration filters its items (`FILTERED_WORKSPACE_LISTS`), on the
 *   workspace FRN; the filter then shows only what `OwnData` allows.
 * - `WorkspaceSettingReads`: the workspace settings a person reads to use it
 *   (`IAM_USER_WORKSPACE_SETTING_READS`: which provider and model the assistant
 *   uses, and what one message to it may spend), on the workspace FRN, and
 *   only when `fluxiq:RequestOrigin` is `panel`: Settings and the dock read
 *   them, and a paired browser's credential is refused them by IAM itself, as
 *   it is the panel assistant's own endpoints. Changing
 *   them, and the workspace's default key, are the workspace's decisions and
 *   are not granted. Nothing else is granted on the workspace FRN: an
 *   unfiltered list across the workspace, and an action on no specific
 *   resource, are denied, except `OwnFluxNodeRuns` below. Sending to the assistant on the workspace's key needs
 *   no key action: the key is released server-side for that one call
 *   (`OwnPanelAssistant`'s `SendPanelMessage`), and `OwnData` never reaches
 *   another person's key, so it is never revealed, listed or changed.
 * - `SelfService`: the actions that change only the caller's own credentials,
 *   the caller's own preferences (`iam:GetMyPreferences`, `iam:UpdateMyPreferences`:
 *   their starting humanness), the caller's own sign-in name in another case
 *   (`iam:RecaseMyUsername`: only its capitals, never another name), on
 *   `user/${fluxiq:PrincipalId}`, and minting a press grant (the mint also
 *   checks the confirmed endpoint against the caller's own policy). Not `iam:CreateUser`,
 *   `iam:UpdateUser` (moves a role) or `iam:Snapshot` (every user). The plan
 *   also names browser management (covered by `OwnData` on the caller's own
 *   `gateway` browsers) and a deletion request, which has no action yet.
 * - `OwnPanelAssistant`: the panel assistant's endpoints for the caller's own
 *   chats (`OWN_PANEL_ASSISTANT`), on `user/${fluxiq:PrincipalId}`, which each
 *   declares, and only when `fluxiq:RequestOrigin` is `panel`: a paired
 *   browser's call carries `extension-chat`, so its credential never reaches
 *   them through this statement (the handlers refuse it as well).
 * - `OwnFluxNodeRuns`: the person's own FluxNode runs (`OWN_FLUXNODE_RUNS`)
 *   on the workspace FRN, from any origin: the panel, a paired client and an
 *   API key all reach them. The FluxNode service, not IAM, keeps each person
 *   to the runs they started, so another person's run answers as unknown.
 * - `OwnCloudBrowsers`: watching a cloud browser and taking control of it
 *   (`environments:View`, `environments:TakeControl`), on the workspace FRN and
 *   the workspace's `environment/*` resources. Creating, starting, stopping and
 *   deleting one are `iam:*Environment` route actions and are not granted here.
 * - `OwnModelKey`: saving, replacing and removing the key the person's own
 *   chats use (`IAM_OWN_MODEL_KEY_ACTIONS`), on `user/${fluxiq:PrincipalId}`,
 *   which each of those endpoints declares as its only resource, from any
 *   origin: the panel, and the person's paired browser, which
 *   `FluxIQBrowserSession` narrows to the same three on the same user. Never on
 *   another person's user or the workspace FRN, so a member never reaches
 *   another person's key or the workspace's assistant key through them, and a
 *   save never writes the workspace's choice (t950).
 * - No `ops:*`, `platform:*`: a user never reaches operator programs.
 */
export const IAM_USER_ACCESS = defineIamPredefinedPolicy("FluxIQUserAccess", "v1", [
  {
    Sid: "OwnData",
    Effect: "Allow",
    Action: ["studio:*", "secrets:*", "gateway:*", "data:Read", "data:Export"],
    Resource: [
      "frn:fluxiq:studio:${fluxiq:WorkspaceId}:*",
      "frn:fluxiq:secrets:${fluxiq:WorkspaceId}:*",
      "frn:fluxiq:gateway:${fluxiq:WorkspaceId}:*",
      "frn:fluxiq:data:${fluxiq:WorkspaceId}:*"
    ],
    Condition: { StringEquals: { "fluxiq:ResourceOwner": "${fluxiq:PrincipalId}" } }
  },
  {
    Sid: "WorkspaceCreate",
    Effect: "Allow",
    Action: ["studio:Create*", "secrets:Create*", "gateway:Create*"],
    Resource: IAM_WORKSPACE_PATTERNS.workspace
  },
  {
    Sid: "WorkspaceFilteredLists",
    Effect: "Allow",
    Action: [...FILTERED_WORKSPACE_LISTS],
    Resource: IAM_WORKSPACE_PATTERNS.workspace
  },
  {
    Sid: "WorkspaceSettingReads",
    Effect: "Allow",
    Action: [...IAM_USER_WORKSPACE_SETTING_READS],
    Resource: IAM_WORKSPACE_PATTERNS.workspace,
    Condition: { StringEquals: { "fluxiq:RequestOrigin": "panel" } }
  },
  {
    Sid: "SelfService",
    Effect: "Allow",
    Action: [
      "iam:SetPassword",
      "iam:SetPin",
      "iam:BeginTotp",
      "iam:ConfirmTotp",
      "iam:DisableTotp",
      "iam:CreateSession",
      "iam:RevokeSession",
      "iam:UnlockVault",
      "iam:LockVault",
      "iam:MintPressGrant",
      "iam:GetMyPreferences",
      "iam:UpdateMyPreferences",
      "iam:RecaseMyUsername"
    ],
    Resource: "frn:fluxiq:iam:${fluxiq:WorkspaceId}:user/${fluxiq:PrincipalId}"
  },
  {
    Sid: "OwnPanelAssistant",
    Effect: "Allow",
    Action: [...OWN_PANEL_ASSISTANT],
    Resource: "frn:fluxiq:iam:${fluxiq:WorkspaceId}:user/${fluxiq:PrincipalId}",
    Condition: { StringEquals: { "fluxiq:RequestOrigin": "panel" } }
  },
  {
    Sid: "OwnFluxNodeRuns",
    Effect: "Allow",
    Action: [...OWN_FLUXNODE_RUNS],
    Resource: IAM_WORKSPACE_PATTERNS.workspace
  },
  {
    Sid: "OwnCloudBrowsers",
    Effect: "Allow",
    Action: ["environments:View", "environments:TakeControl"],
    Resource: [IAM_WORKSPACE_PATTERNS.workspace, "frn:fluxiq:environments:${fluxiq:WorkspaceId}:environment/*"]
  },
  {
    Sid: "OwnModelKey",
    Effect: "Allow",
    Action: [...IAM_OWN_MODEL_KEY_ACTIONS],
    Resource: IAM_WORKSPACE_PATTERNS.ownUser
  },
  {
    Sid: "OwnClientCredentials",
    Effect: "Allow",
    Action: ["gateway:ApprovePairing", "iam:ListApiKeys", "iam:EnrollApiKey", "iam:RevokeApiKey"],
    Resource: "frn:fluxiq:iam:${fluxiq:WorkspaceId}:user/${fluxiq:PrincipalId}",
    Condition: { StringEquals: { "fluxiq:RequestOrigin": "panel" } }
  }
]);
