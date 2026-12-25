import { isModelProviderId, readModelKeyRouterMeta, type ModelKeyRouterMeta } from "@fluxiq/contracts/platform";
import type { JsonObject } from "../../../core/index.ts";
import { getProviderCatalogEntry } from "../../../runtime/models/catalog/index.ts";
import type { GlobalProgramApiRegistry, ProgramApiActor, ProgramApiResponse } from "../../_shared/api.ts";
import { endpointResource } from "../../_shared/iam/index.ts";
import type { SecretKeysService } from "../runtime/service.ts";
import type { SecretKeySummary } from "../types.ts";
import { callerModelAccess, type SecretKeyModelAccessOf, type SecretKeySessionOf } from "./caller-model-access.ts";
import { SECRET_KEYS_ENDPOINTS, type SaveModelKeyProvider } from "./contracts.ts";
import { checkModelKeyBeforeSaving } from "./check-before-saving.ts";
import type { SecretKeySavedKeyCheck } from "./saved-key-check.ts";

/** What the three model-key writes need from the host besides the service. */
export type ModelKeyWritePorts = {
  modelAccessOf?: SecretKeyModelAccessOf | undefined;
  keySessionOf?: SecretKeySessionOf | undefined;
  checkSavedKey?: SecretKeySavedKeyCheck | undefined;
};

const MAX_NAME_LENGTH = 200;

const NO_ACCESS_READING = "This server cannot tell which model key your chats use, so nothing was changed.";
const REFUSALS = {
  replace: { none: "Your chats use no model key yet, so there is none to replace. Save a key first.", lent: "The key your chats use belongs to someone else, so only they can replace it. Save your own key instead." },
  remove: { none: "Your chats use no model key, so there is none to remove.", lent: "The key your chats use belongs to someone else, so only they can remove it." }
} as const;

type Refusal = { ok: false; error: string };

/**
 * `save-model-key`, `replace-model-key` and `remove-model-key`: the key a
 * person's chats use, saved, replaced or removed from the panel or a paired
 * client with nothing but IAM. No password, PIN, authenticator code or
 * confirmation is asked for: the person pressing Save or Remove in their own
 * settings is the whole act (user, 2026-11-14 and 2026-11-16). Each answers the
 * caller's model access read after the change; never the value.
 *
 * Each is decided on the caller's own user (`endpointResource.selfUser()`),
 * never on the workspace or on a key named by the payload: the handlers read
 * nothing but the caller, so there is no other resource they could reach. A
 * policy grants them per person (`FluxIQUserAccess`'s `OwnModelKey`, and
 * `FluxIQBrowserSession` for the session's own person).
 *
 * They are `authoring`, not `program-gated` or `destructive`: the program runs
 * no credential check of its own, and removing one's own key withdraws one's
 * own access as revoking a client does, with nothing of anyone else's removed
 * (t950).
 *
 * Save and replace ask the provider's free check BEFORE the value is stored
 * (`checkModelKeyBeforeSaving`, t950): a key the provider refuses, or whose
 * account has no credit, is never stored and the answer is that refusal (its
 * outcome as the error code, so Activity reads a failed write of that kind and
 * the panel keeps the typed key); an unreachable provider does not block the
 * save, and the stored key reads that outcome.
 *
 * Each changes only the caller's own calls. Saving is their own choice of key
 * (`ModelKeySettings.keySavedBy`), never the workspace's assistant key or
 * model, except that the first key saved into a workspace with no assistant
 * key becomes it (t928), and only when the saver may choose the workspace's
 * assistant key at all, decided exactly as `set-assistant-model` is
 * (`mayChooseForWorkspace`, t950): a member, or a paired browser under
 * `FluxIQBrowserSession`, never sets a workspace choice by saving. Replacing
 * keeps the key's id, so nobody's choice moves; removing drops the caller's own
 * choice, and if it was the workspace's chosen key the workspace is left with
 * none rather than moved onto another person's key.
 */
export function registerModelKeyWriteEndpoints(registry: GlobalProgramApiRegistry, service: SecretKeysService, ports: ModelKeyWritePorts): void {
  const access = (actor: ProgramApiActor, answer: boolean) => {
    if (!ports.modelAccessOf) throw new Error(NO_ACCESS_READING);
    return callerModelAccess({ service, modelAccessOf: ports.modelAccessOf, keySessionOf: ports.keySessionOf, actor, answer });
  };
  const answered = async (actor: ProgramApiActor): Promise<ProgramApiResponse> => ({ ok: true, payload: { modelAccess: await access(actor, true) } });
  /** Whether IAM would let the caller choose the workspace's assistant key: `set-assistant-model`'s own registered action, permission and resource. */
  const mayChooseForWorkspace = async (actor: ProgramApiActor): Promise<boolean> => {
    const registration = registry.endpoints().find((entry) => entry.programId === "secret-keys" && entry.endpoint === SECRET_KEYS_ENDPOINTS.setAssistantModel);
    if (!registration?.action) return false;
    const resources = registration.resource?.of({ programId: "secret-keys", endpoint: registration.endpoint, scope: {}, payload: {}, actor });
    const decided = await registry.decideUnrecorded({ actor, action: registration.action, permission: registration.permission, ...(resources === undefined ? {} : { resources }), programId: "secret-keys" });
    return decided.allowed;
  };
  /** The caller's in-use key when it is their own, or the plain reason it cannot be changed. */
  const ownInUseKey = async (actor: ProgramApiActor, act: keyof typeof REFUSALS): Promise<SecretKeySummary | Refusal> => {
    const id = (await access(actor, false)).key?.id;
    const key = id ? await service.getKeySummary(id) : null;
    if (!key) return { ok: false, error: REFUSALS[act].none };
    return key.createdBy === actor.userId ? key : { ok: false, error: REFUSALS[act].lent };
  };
  const common = {
    programId: "secret-keys",
    permission: "secrets.manage",
    // Decided by IAM alone: the program adds no credential step, and the registry adds none for this classification.
    classification: "authoring",
    accessLevel: "Write",
    // The caller's own user: the only thing these handlers act for (t950).
    resource: endpointResource.selfUser(),
    // Activity says the key was saved, replaced or removed only when it was: the outcome is audited after the handler.
    auditOutcome: true
  } as const;

  registry.register({
    ...common,
    endpoint: SECRET_KEYS_ENDPOINTS.saveModelKey,
    action: "secrets:SaveModelKey",
    assistant: { hidden: "Takes a key's value, which is never given to the assistant." },
    handler: async (request) => {
      const input = readSaveModelKey(request.payload);
      if (!input.ok) return input;
      const actor = request.actor;
      if (!actor) return { ok: false, error: "Sign in to FluxIQ to save a key." };
      if (!ports.modelAccessOf) return { ok: false, error: NO_ACCESS_READING };
      return refusedPlainly(async () => {
        const entry = getProviderCatalogEntry(input.provider);
        const storedValue = input.value ?? "";
        const checked = await checkModelKeyBeforeSaving(
          ports.checkSavedKey,
          { kind: "llm", enabled: true, provider: entry.id },
          storedValue,
          "save",
          input.routerMeta
        );
        if (!checked.ok) return checked;
        const metadata: JsonObject | undefined = input.routerMeta ? { routerMeta: input.routerMeta as unknown as JsonObject } : undefined;
        await service.holdingModelKeysNotice(async () => {
          const key = await service.createKey({
            name: input.name ?? `${entry.displayName} key`,
            value: storedValue,
            kind: "llm",
            provider: entry.id,
            ...(metadata ? { metadata } : {}),
            createdBy: actor.userId
          });
          await service.modelKeys.keySavedBy(key.id, actor.userId, { mayChooseForWorkspace: await mayChooseForWorkspace(actor) });
          checked.record(key);
        });
        return answered(actor);
      });
    }
  });
  registry.register({
    ...common,
    endpoint: SECRET_KEYS_ENDPOINTS.replaceModelKey,
    action: "secrets:ReplaceModelKey",
    assistant: { hidden: "Takes a new key value, which is never given to the assistant." },
    handler: async (request) => {
      const value = readValue(request.payload);
      if (typeof value !== "string") return value;
      const actor = request.actor;
      if (!actor) return { ok: false, error: "Sign in to FluxIQ to replace a key." };
      return refusedPlainly(async () => {
        const key = await ownInUseKey(actor, "replace");
        if ("ok" in key) return key;
        // Checked before the new value replaces the old: a refused value leaves the key and its value as they were (t950).
        const checked = await checkModelKeyBeforeSaving(ports.checkSavedKey, key, value, "replace");
        if (!checked.ok) return checked;
        await service.holdingModelKeysNotice(async () => {
          const replaced = await service.rotateKey({ id: key.id, value, actorUserId: actor.userId });
          checked.record(replaced);
        });
        return answered(actor);
      });
    }
  });
  registry.register({
    ...common,
    endpoint: SECRET_KEYS_ENDPOINTS.removeModelKey,
    action: "secrets:RemoveModelKey",
    assistant: { hidden: "A person removes their own model key themselves; the assistant never does it for them." },
    handler: async (request) => {
      const actor = request.actor;
      if (!actor) return { ok: false, error: "Sign in to FluxIQ to remove a key." };
      return refusedPlainly(async () => {
        const key = await ownInUseKey(actor, "remove");
        if ("ok" in key) return key;
        await service.deleteKey(key.id);
        return answered(actor);
      });
    }
  });
}

function readSaveModelKey(payload: unknown): { ok: true; provider: SaveModelKeyProvider; value: string; name?: string; routerMeta?: ModelKeyRouterMeta } | Refusal {
  const record = recordOf(payload);
  const provider = record.provider;
  if (!isModelProviderId(provider)) return { ok: false, error: `provider must be a supported model provider id` };
  const entry = getProviderCatalogEntry(provider);
  let value = "";
  if (entry.keyPolicy === "required") {
    const read = readValue(payload);
    if (typeof read !== "string") return read;
    value = read;
  } else if (typeof record.value === "string") {
    value = record.value.trim();
  }
  if (record.name !== undefined && typeof record.name !== "string") return { ok: false, error: "name must be text" };
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (name.length > MAX_NAME_LENGTH) return { ok: false, error: "That key name is too long." };
  const routerMeta = readModelKeyRouterMeta(record.routerMeta);
  if (entry.requiresAccountId && !routerMeta?.accountId && !routerMeta?.baseUrl) {
    return { ok: false, error: `${entry.displayName} requires an accountId or custom baseUrl.` };
  }
  return { ok: true, provider, value, ...(name ? { name } : {}), ...(routerMeta ? { routerMeta } : {}) };
}

function readValue(payload: unknown): string | Refusal {
  const value = recordOf(payload).value;
  return typeof value === "string" && value.trim() ? value : { ok: false, error: "value is required" };
}

function recordOf(payload: unknown): Record<string, unknown> {
  return payload !== null && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
}

/** A refusal the service words for a person becomes the reply's error. No message here is built from a value. */
async function refusedPlainly(run: () => Promise<ProgramApiResponse>): Promise<ProgramApiResponse> {
  try {
    return await run();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
