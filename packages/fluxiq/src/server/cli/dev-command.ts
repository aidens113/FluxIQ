import { DEV_USAGE, parseDevArguments } from "./dev-arguments.ts";
import { ServerSettingsFileError } from "../../framework/index.ts";
import { FluxIQDataRootHeldError } from "../data-root-owner/index.ts";
import { runDev, type DevServer } from "./run-dev.ts";

/**
 * `fluxiq dev`, in this process: serves until Ctrl+C (or SIGTERM), then closes its
 * listeners and instance and exits; a second Ctrl+C exits at once. Resolves with the exit
 * code once the server is up (it keeps the process alive) or the start was refused.
 */
export async function runDevCommand(args: readonly string[]): Promise<number> {
  const parsed = parseDevArguments(args);
  if (!parsed.ok) {
    console.error(`${parsed.error}\n\n${DEV_USAGE}`);
    return 2;
  }
  const controller = new AbortController();
  let dev: DevServer | undefined;
  let stopping = false;
  const onSignal = (): void => {
    if (stopping) process.exit(130);
    stopping = true;
    controller.abort(new Error("The engine was stopped."));
    console.log("Stopping FluxIQ...");
    dev?.stop().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error("[FluxIQ] FluxIQ did not stop cleanly:", error);
        process.exit(1);
      }
    );
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("SIGHUP", onSignal);
  if (process.platform === "win32") process.on("SIGBREAK", onSignal);
  if (process.connected) process.on("disconnect", onSignal);
  try {
    // Install shutdown handling before startup: the wrapper can die while a
    // browser is still launching, including on Windows where kill is abrupt.
    dev = await runDev(parsed.value, console.log, { signal: controller.signal, onHostFailure: () => process.exit(1) });
    if (stopping) {
      await dev.stop();
      return 0;
    }
    process.send?.({ type: "fluxiq.ready", apiUrl: dev.server.apiUrl, gatewayUrl: dev.server.gatewayUrl });
    return 0;
  } catch (error) {
    if (stopping) return 0;
    // Another server holds the data directory, or the settings file is wrong: say so plainly, without a stack.
    if (!(error instanceof FluxIQDataRootHeldError || error instanceof ServerSettingsFileError)) throw error;
    console.error(error.message);
    // An IPC channel from a parent (the SDK's bin running `fluxiq dev`) would keep this process alive.
    process.off("disconnect", onSignal);
    if (process.connected) process.disconnect();
    return 1;
  }
}
