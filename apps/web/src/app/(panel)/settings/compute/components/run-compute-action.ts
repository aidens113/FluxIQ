import { ComputeRequestError } from "./compute-request-error";

/** Runs one change and turns a failure into the sentence to show; the change itself says nothing on success. */
export async function runComputeAction(action: () => Promise<unknown>): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await action();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof ComputeRequestError ? error.message : "That could not be done. Try again." };
  }
}
