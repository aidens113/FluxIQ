// The inline form of the key card: grouped Provider selector across all 27 providers, dynamic fields per provider
// (`billingClass`, `accountId` when required, `baseUrl` and `apiKind` for custom/local overrides, hidden key input
// when `keyPolicy === "none"`, optional key when `"optional"`), and Name (optional). Replace asks for the key alone.
// The pasted value lives only in its field and is cleared on `clear()`; nothing else keeps it.

import { createElement } from "../../dom/index.ts";
import {
  MODEL_KEY_PROVIDER_GROUPS,
  defaultBillingClassForProvider,
  defaultModelKeyProviders,
  type ModelKeyApiKind,
  type ModelKeyBillingClass,
  type ModelKeyProvider,
  type ModelKeyRouterMetaInput
} from "./providers.ts";

/** What the form hands the card on Save. */
export type ModelKeyFormValues = {
  provider: ModelKeyProvider;
  name: string;
  value: string;
  routerMeta?: ModelKeyRouterMetaInput;
};

/** What the form needs to draw itself. */
export type ModelKeyFormOptions = {
  providers: readonly ModelKeyProvider[];
  /** `replace` asks for the key alone. */
  mode: "add" | "replace";
  /** Save and check was pressed. */
  onSave(): void;
  /** Given, the form shows a Cancel button that calls it. */
  onCancel?(): void;
};

/** The mounted form. */
export type ModelKeyForm = {
  readonly element: HTMLElement;
  values(): ModelKeyFormValues;
  /** Forgets the pasted value. */
  clear(): void;
  /** Shows what went wrong under the button; "" lifts it. */
  problem(message: string): void;
  /** Locks the fields and the button while a save is being checked. */
  busy(on: boolean): void;
  /** Puts a second button after the problem (the host's own way to add the key). */
  offer(button: HTMLElement | null): void;
};

const API_KIND_OPTIONS: ReadonlyArray<{ value: ModelKeyApiKind; label: string }> = [
  { value: "openai_compatible", label: "OpenAI-compatible" },
  { value: "anthropic", label: "Anthropic Messages" },
  { value: "google_gemini", label: "Google Gemini" }
];

const BILLING_CLASS_OPTIONS: ReadonlyArray<{ value: ModelKeyBillingClass; label: string }> = [
  { value: "free", label: "Free tier" },
  { value: "paid", label: "Paid" },
  { value: "local", label: "Local" }
];

let counter = 0;

function buildProviderOptions(providers: readonly ModelKeyProvider[]): HTMLElement[] {
  const hasGroups = providers.some((item) => item.group !== undefined);
  if (!hasGroups) {
    return providers.map((item) => createElement("option", { text: item.label, attrs: { value: item.id } }));
  }
  const nodes: HTMLElement[] = [];
  for (const group of MODEL_KEY_PROVIDER_GROUPS) {
    const members = providers.filter((item) => (item.group ?? "custom") === group.id);
    if (members.length === 0) continue;
    nodes.push(
      createElement(
        "optgroup",
        { attrs: { label: group.label } },
        members.map((item) => createElement("option", { text: item.label, attrs: { value: item.id } }))
      )
    );
  }
  return nodes;
}

/** Creates the form. */
export function createModelKeyForm(options: ModelKeyFormOptions): ModelKeyForm {
  const providers = options.providers.length > 0 ? options.providers : defaultModelKeyProviders;
  const id = `model-key-${(counter += 1)}`;
  const provider = createElement(
    "select",
    { id: `${id}-provider`, className: "model-key-input", attrs: { name: "provider" } },
    buildProviderOptions(providers)
  );
  provider.value = providers[0]!.id;

  const value = createElement("input", {
    id: `${id}-value`,
    className: "model-key-input",
    attrs: { type: "password", name: "key", autocomplete: "off", spellcheck: "false", placeholder: "Paste your key" }
  });
  const keyLabel = createElement("label", { className: "model-key-label", text: "Key", attrs: { for: value.id } });
  const link = createElement("a", {
    className: "model-key-link",
    text: "Where do I get one?",
    attrs: { target: "_blank", rel: "noopener noreferrer", href: providers[0]!.keyUrl || "" }
  });
  const keyField = createElement("div", { className: "model-key-field" }, [keyLabel, value, link]);

  const billingClass = createElement(
    "select",
    { id: `${id}-billing-class`, className: "model-key-input", attrs: { name: "billingClass" } },
    BILLING_CLASS_OPTIONS.map((item) => createElement("option", { text: item.label, attrs: { value: item.value } }))
  );
  const accountId = createElement("input", {
    id: `${id}-account-id`,
    className: "model-key-input",
    attrs: { type: "text", name: "accountId", autocomplete: "off", spellcheck: "false", placeholder: "Cloudflare account ID" }
  });
  const baseUrl = createElement("input", {
    id: `${id}-base-url`,
    className: "model-key-input",
    attrs: { type: "url", name: "baseUrl", autocomplete: "off", spellcheck: "false", placeholder: providers[0]!.defaultBaseUrl ?? "http://127.0.0.1:8000/v1" }
  });
  const apiKind = createElement(
    "select",
    { id: `${id}-api-kind`, className: "model-key-input", attrs: { name: "apiKind" } },
    API_KIND_OPTIONS.map((item) => createElement("option", { text: item.label, attrs: { value: item.value } }))
  );
  const name = createElement("input", {
    id: `${id}-name`,
    className: "model-key-input",
    attrs: { type: "text", name: "name", autocomplete: "off", placeholder: `${providers[0]!.name} key` }
  });

  const problem = createElement("p", { className: "model-key-problem", hidden: true, attrs: { role: "alert" } });
  const offered = createElement("div", { className: "model-key-offer", hidden: true });
  const save = createElement("button", { className: "model-key-save", text: "Save and check", attrs: { type: "button" } });
  const cancel = createElement("button", {
    className: "model-key-keep",
    text: "Cancel",
    attrs: { type: "button" },
    hidden: options.onCancel === undefined
  });

  const selected = (): ModelKeyProvider => providers.find((item) => item.id === provider.value) ?? providers[0]!;
  const field = (labelText: string, control: HTMLElement, extra?: HTMLElement) =>
    createElement("div", { className: "model-key-field" }, [
      createElement("label", { className: "model-key-label", text: labelText, attrs: { for: control.id } }),
      control,
      ...(extra === undefined ? [] : [extra])
    ]);

  const billingField = field("Billing class", billingClass);
  const accountIdField = field("Account ID", accountId);
  const baseUrlField = field("Base URL", baseUrl);
  const apiKindField = field("API format", apiKind);

  function syncProviderFields(): void {
    const now = selected();
    const keyPolicy = now.keyPolicy ?? "required";
    const isAdd = options.mode === "add";

    if (now.keyUrl) {
      link.setAttribute("href", now.keyUrl);
      link.hidden = false;
    } else {
      link.setAttribute("href", "");
      link.hidden = true;
    }
    name.setAttribute("placeholder", `${now.name} key`);

    if (isAdd) {
      keyField.hidden = keyPolicy === "none";
      keyLabel.textContent = keyPolicy === "optional" ? "Key (optional)" : "Key";
      value.setAttribute("placeholder", keyPolicy === "optional" ? "Optional API key" : "Paste your key");
      billingClass.value = defaultBillingClassForProvider(now);
      accountIdField.hidden = !now.requiresAccountId;
      const showBaseUrl = now.id === "custom" || Boolean(now.local) || now.group === "local";
      baseUrlField.hidden = !showBaseUrl;
      baseUrl.setAttribute("placeholder", now.defaultBaseUrl ?? "http://127.0.0.1:8000/v1");
      apiKindField.hidden = now.id !== "custom";
      apiKind.value = now.apiKind ?? "openai_compatible";
    } else {
      keyField.hidden = false;
      keyLabel.textContent = "Key";
      value.setAttribute("placeholder", "Paste your key");
      billingField.hidden = true;
      accountIdField.hidden = true;
      baseUrlField.hidden = true;
      apiKindField.hidden = true;
    }
  }

  syncProviderFields();
  provider.addEventListener("change", () => {
    accountId.value = "";
    baseUrl.value = "";
    syncProviderFields();
  });

  const submit = () => options.onSave();
  save.addEventListener("click", submit);
  cancel.addEventListener("click", () => options.onCancel?.());
  value.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Enter") submit();
  });

  const fields = [
    ...(options.mode === "add" ? [field("Provider", provider)] : []),
    keyField,
    ...(options.mode === "add" ? [billingField, accountIdField, baseUrlField, apiKindField, field("Name (optional)", name)] : [])
  ];
  const element = createElement(
    "div",
    { className: "model-key-form", attrs: { "data-mode": options.mode } },
    [...fields, createElement("div", { className: "model-key-buttons" }, [save, cancel]), problem, offered]
  );
  const inputs = [provider, value, billingClass, accountId, baseUrl, apiKind, name];

  return {
    element,
    values() {
      const now = selected();
      const keyPolicy = now.keyPolicy ?? "required";
      const keyVal = options.mode === "add" && keyPolicy === "none" ? "" : value.value.trim();
      const out: ModelKeyFormValues = { provider: now, name: name.value.trim(), value: keyVal };
      if (options.mode === "add") {
        const meta: ModelKeyRouterMetaInput = {};
        const pickedBilling = billingClass.value as ModelKeyBillingClass;
        if (pickedBilling && pickedBilling !== defaultBillingClassForProvider(now)) meta.billingClass = pickedBilling;
        const acct = accountId.value.trim();
        if (now.requiresAccountId && acct) meta.accountId = acct;
        const url = baseUrl.value.trim();
        if (!baseUrlField.hidden && url) meta.baseUrl = url;
        if (now.id === "custom" && apiKind.value) meta.apiKind = apiKind.value as ModelKeyApiKind;
        if (Object.keys(meta).length > 0) out.routerMeta = meta;
      }
      return out;
    },
    clear() {
      value.value = "";
    },
    problem(message) {
      if (problem.textContent !== message) problem.textContent = message;
      problem.hidden = message === "";
    },
    busy(on) {
      for (const input of inputs) input.disabled = on;
      save.disabled = on;
      cancel.disabled = on;
      save.textContent = on ? "Checking..." : "Save and check";
    },
    offer(button) {
      offered.replaceChildren(...(button === null ? [] : [button]));
      offered.hidden = button === null;
    }
  };
}
