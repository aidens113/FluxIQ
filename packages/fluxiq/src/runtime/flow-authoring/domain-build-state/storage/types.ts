import type { JsonObject } from "../../../../core/index.ts";

/**
 * A place under one Flow's domain build state: the Flow, and the segments
 * below its `domain-build-state` directory (`../layout.ts`). A record's last
 * segment is its name; a tree's is a directory.
 */
export type AutomationStudioDomainBuildStatePlace = {
  readonly projectId: string;
  readonly flowId: string;
  readonly path: readonly string[];
};

/**
 * Where the records live: program-state documents under a storage root, in
 * either layout (`./files.ts`), or this process's memory for a service with no
 * root (`./memory.ts`). Every method fails as its storage fails; none answers
 * a failure as absence.
 */
export type AutomationStudioDomainBuildStateStorage = {
  /** The record at `place`, or undefined when none is stored there. */
  read(place: AutomationStudioDomainBuildStatePlace): Promise<JsonObject | undefined>;
  /** Stores `record` at `place`, replacing what was there and nothing else. */
  write(place: AutomationStudioDomainBuildStatePlace, record: JsonObject): Promise<void>;
  /** Removes the record at `place`, if there is one. */
  remove(place: AutomationStudioDomainBuildStatePlace): Promise<void>;
  /** Removes every record under the directory `place`. */
  removeTree(place: AutomationStudioDomainBuildStatePlace): Promise<void>;
  /** The record named `name` in each directory directly under `place`. */
  children(place: AutomationStudioDomainBuildStatePlace, name: string): Promise<JsonObject[]>;
};
