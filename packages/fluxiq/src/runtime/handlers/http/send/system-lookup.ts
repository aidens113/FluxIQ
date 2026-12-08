import { lookup } from "node:dns/promises";
import type { HandOffLookup } from "../address/index.ts";

/** The system resolver: every IP the host has, in the order the system gives them. */
export const handOffSystemLookup: HandOffLookup = async (hostname) => await lookup(hostname, { all: true, verbatim: true });
