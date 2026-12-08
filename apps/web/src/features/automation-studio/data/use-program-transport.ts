"use client";

import { useProgramApi } from "../../engine-requests";
import type { ProgramCommandTransport } from "./program-transport";

export function useProgramTransport(programId: string): ProgramCommandTransport {
  return useProgramApi(programId);
}