import path from "node:path";
import { readFileSync } from "node:fs";
import { activeServerSettings, isServerSettingsLayer, serverSetting, type ServerSettingsLayer } from "fluxiq";
import { FileEmailSender, NoneEmailSender, ResendEmailSender, SmtpEmailSender, parseSmtpEndpoint, type EmailSender, type SmtpEmailOptions } from "fluxiq/platform";

type Env = Readonly<Record<string, string | undefined>>;

const SMTP_SCHEME = /^(?:smtp|smtps|smtp\+starttls):\/\//u;

/**
 * Builds the email sender named by `server.email.sender` (or explicit `value`):
 * `none` sends nothing, `file` (the default) writes to `defaultDirectory`, and
 * `file:<dir>` writes to `<dir>`, absolute or resolved from `cwd`. `resend`
 * uses explicit operator credentials (`server.email.apiKeyFile` or the
 * environment-only `FLUXIQ_EMAIL_API_KEY`) and `server.email.from`.
 * `smtp://host:port`, `smtp+starttls://host:port` or `smtps://host:port`
 * deliver over SMTP from `server.email.from`; an authenticated relay uses
 * `server.email.smtpUsername` and `server.email.smtpPasswordFile` (never sent
 * over plain `smtp://`), and a private relay's CA may be named by
 * `server.email.smtpCaFile`.
 */
export function resolveEmailSender(
  value: string | undefined,
  defaultDirectory: string,
  cwd: string = process.cwd(),
  envOrServer: Env | ServerSettingsLayer = process.env,
  explicitServer?: ServerSettingsLayer
): EmailSender {
  const env: Env = isServerSettingsLayer(envOrServer) ? {} : envOrServer;
  const server = activeServerSettings(envOrServer, explicitServer);
  const setting = (value !== undefined ? value : (serverSetting<string>("server.email.sender", server) ?? "file")).trim();
  if (setting === "none") return new NoneEmailSender();
  if (setting === "resend") return new ResendEmailSender({ apiKey: emailApiKey(env, server, cwd), from: serverSetting<string>("server.email.from", server) ?? "" });
  if (SMTP_SCHEME.test(setting)) return new SmtpEmailSender(smtpOptions(setting, server, cwd));
  if (setting === "" || setting === "file") return new FileEmailSender({ directory: defaultDirectory });
  if (setting.startsWith("file:")) {
    const directory = setting.slice("file:".length).trim();
    if (directory === "") throw new Error("server.email.sender file: needs a directory (file:<dir>).");
    return new FileEmailSender({ directory: path.resolve(cwd, directory) });
  }
  throw new Error("server.email.sender must be none, file or file:<dir>, resend, or smtp://host:port (also smtp+starttls:// and smtps://).");
}

function emailApiKey(env: Env, server: ServerSettingsLayer, cwd: string): string {
  const file = serverSetting<string>("server.email.apiKeyFile", server)?.trim();
  const direct = env.FLUXIQ_EMAIL_API_KEY?.trim();
  if (file && direct) throw new Error("Configure only one platform email API key source.");
  if (!file) return direct ?? "";
  try { return readFileSync(path.resolve(cwd, file), "utf8").trim(); }
  catch { throw new Error("Platform email API key file could not be read."); }
}

function smtpOptions(setting: string, server: ServerSettingsLayer, cwd: string): SmtpEmailOptions {
  const options: SmtpEmailOptions = { endpoint: parseSmtpEndpoint(setting), from: serverSetting<string>("server.email.from", server) ?? "" };
  const username = serverSetting<string>("server.email.smtpUsername", server)?.trim() ?? "";
  const secretFile = serverSetting<string>("server.email.smtpPasswordFile", server)?.trim() ?? "";
  if ((username === "") !== (secretFile === "")) throw new Error("An SMTP sign-in needs both server.email.smtpUsername and server.email.smtpPasswordFile.");
  if (username !== "") options.auth = { username, secret: readSecretFile(secretFile, cwd, "SMTP password file") };
  const authorityFile = serverSetting<string>("server.email.smtpCaFile", server)?.trim() ?? "";
  if (authorityFile !== "") options.trustedCertificates = readSecretFile(authorityFile, cwd, "SMTP certificate authority file");
  return options;
}

function readSecretFile(file: string, cwd: string, what: string): string {
  try { return readFileSync(path.resolve(cwd, file), "utf8").trim(); }
  catch { throw new Error(`The ${what} could not be read.`); }
}
