import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverStringSchema } from "../schemas/index.ts";

const SERVER = { kind: "server", layers: ["default", "server"], merge: "replace", carrier: "none" } as const;

/** Platform email transport settings. Raw API keys remain environment-only; only file paths appear here. */
export const SERVER_EMAIL_SETTINGS: readonly SettingDefinition<unknown>[] = Object.freeze([
  {
    ...SERVER,
    key: "server.email.sender",
    schema: serverStringSchema(),
    default: "file",
    description: "Platform email delivery target: none, file, file:<dir>, resend, or smtp(s)/smtp+starttls://host:port."
  },
  {
    ...SERVER,
    key: "server.email.from",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none; required for resend and SMTP delivery.",
    description: "Sender address used on outgoing platform emails."
  },
  {
    ...SERVER,
    key: "server.email.apiKeyFile",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none; falls back to the FLUXIQ_EMAIL_API_KEY environment variable.",
    description: "Path to the file holding the platform email provider API key."
  },
  {
    ...SERVER,
    key: "server.email.smtpUsername",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none.",
    description: "Sign-in username for an authenticated SMTP relay."
  },
  {
    ...SERVER,
    key: "server.email.smtpPasswordFile",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none.",
    description: "Path to the file holding the SMTP relay credential."
  },
  {
    ...SERVER,
    key: "server.email.smtpCaFile",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none.",
    description: "Path to the trusted certificate authority file for a private SMTP relay."
  }
]);
