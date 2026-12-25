import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

/** Verified permissive upstream sources sampled for L2 environment priors. */
export const ANDROID_ENV_LICENSE_URL =
  "https://raw.githubusercontent.com/google-deepmind/android_env/main/LICENSE" as const;
export const ANDROID_ENV_PROTO_BASE =
  "https://raw.githubusercontent.com/google-deepmind/android_env/main/android_env/proto/a11y" as const;
export const ANDROID_CONTROL_LICENSE_URL =
  "https://raw.githubusercontent.com/google-research/google-research/master/LICENSE" as const;
export const ANDROID_CONTROL_README_URL =
  "https://raw.githubusercontent.com/google-research/google-research/master/android_control/README.md" as const;
export const OSWORLD_LICENSE_URL =
  "https://raw.githubusercontent.com/xlang-ai/OSWorld/main/LICENSE" as const;
export const OSWORLD_INDEX_URL =
  "https://raw.githubusercontent.com/xlang-ai/OSWorld/main/evaluation_examples/test_all.json" as const;
export const OSWORLD_EXAMPLE_BASE =
  "https://raw.githubusercontent.com/xlang-ai/OSWorld/main/evaluation_examples/examples" as const;
export const TLDR_LICENSE_URL =
  "https://raw.githubusercontent.com/tldr-pages/tldr/main/LICENSE.md" as const;
export const TLDR_PAGE_BASE =
  "https://raw.githubusercontent.com/tldr-pages/tldr/main/pages" as const;

const NON_WEB_OSWORLD_DOMAINS = [
  "os",
  "vs_code",
  "libreoffice_writer",
  "libreoffice_calc",
  "libreoffice_impress",
  "gimp",
  "vlc",
  "thunderbird",
  "multi_apps"
] as const;

const OSWORLD_SAMPLES_PER_DOMAIN = 6;

const TLDR_TARGET_PAGES: readonly (readonly [osDir: "common" | "linux", page: string])[] = [
  ["common", "git"],
  ["common", "git-status"],
  ["common", "git-diff"],
  ["common", "git-commit"],
  ["common", "git-push"],
  ["common", "git-pull"],
  ["common", "git-rebase"],
  ["common", "git-reset"],
  ["common", "git-checkout"],
  ["common", "git-log"],
  ["common", "docker"],
  ["common", "docker-build"],
  ["common", "docker-run"],
  ["common", "docker-logs"],
  ["common", "docker-rm"],
  ["common", "docker-compose"],
  ["common", "docker-system"],
  ["common", "kubectl"],
  ["common", "kubectl-get"],
  ["common", "kubectl-apply"],
  ["common", "kubectl-logs"],
  ["common", "kubectl-delete"],
  ["common", "kubectl-rollout"],
  ["common", "npm"],
  ["common", "pnpm"],
  ["common", "node"],
  ["common", "cargo"],
  ["common", "pytest"],
  ["common", "make"],
  ["common", "terraform"],
  ["common", "psql"],
  ["common", "ssh"],
  ["common", "curl"],
  ["common", "grep"],
  ["common", "find"],
  ["common", "ls"],
  ["common", "cat"],
  ["common", "chmod"],
  ["common", "chown"],
  ["common", "rm"],
  ["common", "mv"],
  ["common", "cp"],
  ["common", "mkdir"],
  ["common", "tar"],
  ["common", "ps"],
  ["common", "kill"],
  ["linux", "systemctl"],
  ["linux", "journalctl"]
];

export type DesktopMobilePriorsSnapshot = {
  readonly schemaVersion: "1.0.0";
  readonly sampledAt: string;
  readonly sources: {
    readonly androidEnv: {
      readonly url: string;
      readonly license: "Apache-2.0";
      readonly licenseVerified: boolean;
      readonly nodeFields: readonly string[];
      readonly windowTypes: readonly string[];
      readonly actionFields: readonly string[];
    };
    readonly androidControl: {
      readonly url: string;
      readonly license: "Apache-2.0";
      readonly licenseVerified: boolean;
      readonly actionTypes: readonly string[];
    };
    readonly osworld: {
      readonly url: string;
      readonly license: "Apache-2.0";
      readonly licenseVerified: boolean;
      readonly domainsExcluded: readonly string[];
      readonly domainCounts: Readonly<Record<string, number>>;
      readonly sampledTaskCount: number;
      readonly relatedApps: readonly string[];
      readonly evaluatorFuncs: readonly string[];
      readonly instructionVerbCounts: Readonly<Record<string, number>>;
      readonly envChangeCount: number;
    };
  };
};

export type TldrCommandPrior = {
  readonly command: string;
  readonly osDir: "common" | "linux";
  readonly summary: string;
  readonly exampleCount: number;
  readonly destructiveHints: readonly string[];
};

export type CliDevopsPriorsSnapshot = {
  readonly schemaVersion: "1.0.0";
  readonly sampledAt: string;
  readonly sources: {
    readonly tldr: {
      readonly url: string;
      readonly license: "CC-BY-4.0";
      readonly licenseVerified: boolean;
      readonly pageCount: number;
      readonly commands: readonly TldrCommandPrior[];
    };
  };
};

async function fetchText(url: string, timeoutMs = 10_000): Promise<string> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) {
      throw new Error(`fetch_failed:${String(res.status)}:${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function isApache2(licenseText: string): boolean {
  return /Apache License\s+Version 2\.0/iu.test(licenseText);
}

function isCcBy4(licenseText: string): boolean {
  return /Creative Commons Attribution 4\.0/iu.test(licenseText) && !/share\s*-?\s*alike|non\s*-?\s*commercial/iu.test(licenseText);
}

function extractProtoFields(protoText: string, messageName: string): string[] {
  const blockMatch = new RegExp(`message\\s+${messageName}\\s*\\{([\\s\\S]*?)\\n\\}`, "u").exec(protoText);
  if (blockMatch?.[1] === undefined) return [];
  const fields: string[] = [];
  const fieldPattern = /^\s*(?:repeated\s+)?[A-Za-z0-9_.]+\s+([a-z][a-z0-9_]*)\s*=\s*\d+;/gmu;
  for (const match of blockMatch[1].matchAll(fieldPattern)) {
    const name = match[1];
    if (name !== undefined && !fields.includes(name)) {
      fields.push(name);
    }
  }
  return fields.sort();
}

function extractProtoEnumValues(protoText: string, enumName: string): string[] {
  const blockMatch = new RegExp(`enum\\s+${enumName}\\s*\\{([\\s\\S]*?)\\}`, "u").exec(protoText);
  if (blockMatch?.[1] === undefined) return [];
  const values: string[] = [];
  const valuePattern = /^\s*([A-Z][A-Z0-9_]+)\s*=\s*\d+;/gmu;
  for (const match of blockMatch[1].matchAll(valuePattern)) {
    const name = match[1];
    if (name !== undefined && !values.includes(name)) {
      values.push(name);
    }
  }
  return values.sort();
}

function extractAndroidControlActions(readmeText: string): string[] {
  const sectionMatch = /## Action space([\s\S]*?)## Comparison/u.exec(readmeText);
  if (sectionMatch?.[1] === undefined) return [];
  const actions: string[] = [];
  const pattern = /^\*\s+`([a-z_]+)`:/gmu;
  for (const match of sectionMatch[1].matchAll(pattern)) {
    const action = match[1];
    if (action !== undefined && !actions.includes(action)) {
      actions.push(action);
    }
  }
  return actions.sort();
}

const OSWORLD_TRACKED_VERBS = [
  "open",
  "create",
  "save",
  "delete",
  "remove",
  "change",
  "set",
  "export",
  "import",
  "copy",
  "move",
  "rename",
  "install",
  "uninstall",
  "enable",
  "disable",
  "close",
  "find",
  "search",
  "sort",
  "filter",
  "add",
  "edit",
  "update",
  "select",
  "format",
  "play",
  "send",
  "convert"
] as const;

const DESTRUCTIVE_HINT_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ["force_flag", /--force\b|`[^`]*\s-f\b/iu],
  ["recursive_delete", /\brm\s+[^\n`]*-[a-z]*r[a-z]*f|\brm\s+[^\n`]*-[a-z]*f[a-z]*r/iu],
  ["hard_reset", /--hard\b/iu],
  ["delete_operation", /\bdelete\b/iu],
  ["destroy_operation", /\bdestroy\b/iu],
  ["remove_operation", /\bremove\b/iu],
  ["drop_operation", /\bdrop\b/iu],
  ["terminate_process", /\bkill\b|\bterminate\b|\bforcefully\b/iu],
  ["permission_change", /\bchmod\b|\bchown\b|\bpermissions?\b/iu]
];

function extractTldrSummary(markdown: string): { summary: string; exampleCount: number; destructiveHints: string[] } {
  const lines = markdown.split(/\r?\n/u);
  let summary = "";
  let exampleCount = 0;
  for (const line of lines) {
    if (summary.length === 0 && line.startsWith("> ") && !line.startsWith("> More information:")) {
      summary = line.slice(2).trim().replace(/\.$/u, "");
    }
    if (line.startsWith("- ")) {
      exampleCount += 1;
    }
  }
  const destructiveHints: string[] = [];
  for (const [hint, pattern] of DESTRUCTIVE_HINT_PATTERNS) {
    if (pattern.test(markdown)) {
      destructiveHints.push(hint);
    }
  }
  return { summary, exampleCount, destructiveHints: destructiveHints.sort() };
}

/** Fetches and parses real permissive priors for Desktop/Mobile accessibility (Apache-2.0). */
export async function sampleDesktopMobilePriors(): Promise<DesktopMobilePriorsSnapshot> {
  const [aeLic, acLic, oswLic, nodeProto, winProto, actProto, acReadme, oswIndexRaw] = await Promise.all([
    fetchText(ANDROID_ENV_LICENSE_URL),
    fetchText(ANDROID_CONTROL_LICENSE_URL),
    fetchText(OSWORLD_LICENSE_URL),
    fetchText(`${ANDROID_ENV_PROTO_BASE}/android_accessibility_node_info.proto`),
    fetchText(`${ANDROID_ENV_PROTO_BASE}/android_accessibility_window_info.proto`),
    fetchText(`${ANDROID_ENV_PROTO_BASE}/android_accessibility_action.proto`),
    fetchText(ANDROID_CONTROL_README_URL),
    fetchText(OSWORLD_INDEX_URL)
  ]);

  if (!isApache2(aeLic)) throw new Error("license_check_failed:android_env");
  if (!isApache2(acLic)) throw new Error("license_check_failed:android_control");
  if (!isApache2(oswLic)) throw new Error("license_check_failed:osworld");

  const oswIndex = JSON.parse(oswIndexRaw) as Record<string, string[]>;
  const domainCounts: Record<string, number> = {};
  const fetchTasks: Promise<{
    readonly relatedApps: readonly string[];
    readonly evaluatorFuncs: readonly string[];
    readonly instruction: string;
    readonly envChange: boolean;
  }>[] = [];

  for (const domain of NON_WEB_OSWORLD_DOMAINS) {
    const ids = oswIndex[domain] ?? [];
    const chosen = ids.slice(0, OSWORLD_SAMPLES_PER_DOMAIN);
    domainCounts[domain] = chosen.length;
    for (const id of chosen) {
      fetchTasks.push(
        fetchText(`${OSWORLD_EXAMPLE_BASE}/${domain}/${id}.json`).then((raw) => {
          const parsed = JSON.parse(raw) as {
            related_apps?: string[];
            instruction?: string;
            possibility_of_env_change?: string;
            evaluator?: { func?: string | string[] };
          };
          const funcs = Array.isArray(parsed.evaluator?.func)
            ? parsed.evaluator.func
            : typeof parsed.evaluator?.func === "string"
              ? [parsed.evaluator.func]
              : [];
          return {
            relatedApps: parsed.related_apps ?? [],
            evaluatorFuncs: funcs,
            instruction: parsed.instruction ?? "",
            envChange: parsed.possibility_of_env_change === "high" || parsed.possibility_of_env_change === "medium"
          };
        })
      );
    }
  }

  const sampledTasks = await Promise.all(fetchTasks);
  const appSet = new Set<string>();
  const funcSet = new Set<string>();
  const verbCounts: Record<string, number> = {};
  let envChangeCount = 0;

  for (const task of sampledTasks) {
    for (const app of task.relatedApps) {
      const normalized = app.trim().toLowerCase();
      if (normalized.length > 0 && normalized !== "chrome") appSet.add(normalized);
    }
    for (const fn of task.evaluatorFuncs) {
      const normalized = fn.trim().toLowerCase();
      if (normalized.length > 0) funcSet.add(normalized);
    }
    if (task.envChange) envChangeCount += 1;
    const words = task.instruction.toLowerCase().split(/[^a-z0-9]+/u);
    for (const verb of OSWORLD_TRACKED_VERBS) {
      if (words.includes(verb)) {
        verbCounts[verb] = (verbCounts[verb] ?? 0) + 1;
      }
    }
  }

  const sortedVerbCounts: Record<string, number> = {};
  for (const key of Object.keys(verbCounts).sort()) {
    sortedVerbCounts[key] = verbCounts[key] ?? 0;
  }

  return {
    schemaVersion: "1.0.0",
    sampledAt: new Date().toISOString().slice(0, 10),
    sources: {
      androidEnv: {
        url: ANDROID_ENV_PROTO_BASE,
        license: "Apache-2.0",
        licenseVerified: true,
        nodeFields: extractProtoFields(nodeProto, "AndroidAccessibilityNodeInfo"),
        windowTypes: extractProtoEnumValues(winProto, "WindowType"),
        actionFields: extractProtoFields(actProto, "AndroidAccessibilityAction")
      },
      androidControl: {
        url: ANDROID_CONTROL_README_URL,
        license: "Apache-2.0",
        licenseVerified: true,
        actionTypes: extractAndroidControlActions(acReadme)
      },
      osworld: {
        url: OSWORLD_INDEX_URL,
        license: "Apache-2.0",
        licenseVerified: true,
        domainsExcluded: ["chrome"],
        domainCounts,
        sampledTaskCount: sampledTasks.length,
        relatedApps: [...appSet].sort(),
        evaluatorFuncs: [...funcSet].sort(),
        instructionVerbCounts: sortedVerbCounts,
        envChangeCount
      }
    }
  };
}

/** Fetches and parses real permissive priors for CLI/DevOps commands from tldr-pages (CC-BY-4.0). */
export async function sampleCliDevopsPriors(): Promise<CliDevopsPriorsSnapshot> {
  const tldrLicense = await fetchText(TLDR_LICENSE_URL);
  if (!isCcBy4(tldrLicense)) throw new Error("license_check_failed:tldr");

  const commands: TldrCommandPrior[] = await Promise.all(
    TLDR_TARGET_PAGES.map(async ([osDir, command]) => {
      const md = await fetchText(`${TLDR_PAGE_BASE}/${osDir}/${command}.md`);
      const parsed = extractTldrSummary(md);
      return {
        command,
        osDir,
        summary: parsed.summary,
        exampleCount: parsed.exampleCount,
        destructiveHints: parsed.destructiveHints
      };
    })
  );

  commands.sort((left, right) => (left.command < right.command ? -1 : left.command > right.command ? 1 : 0));

  return {
    schemaVersion: "1.0.0",
    sampledAt: new Date().toISOString().slice(0, 10),
    sources: {
      tldr: {
        url: TLDR_PAGE_BASE,
        license: "CC-BY-4.0",
        licenseVerified: true,
        pageCount: commands.length,
        commands
      }
    }
  };
}

/** Writes both sampled permissive prior snapshots cleanly to `dataDir`. */
export async function writeSampledPriorSnapshots(dataDir: string): Promise<{
  readonly desktopMobile: DesktopMobilePriorsSnapshot;
  readonly cliDevops: CliDevopsPriorsSnapshot;
}> {
  await mkdir(dataDir, { recursive: true });
  const [desktopMobile, cliDevops] = await Promise.all([
    sampleDesktopMobilePriors(),
    sampleCliDevopsPriors()
  ]);
  await Promise.all([
    writeFile(
      path.join(dataDir, "desktop-mobile-priors.json"),
      `${JSON.stringify(desktopMobile, null, 2)}\n`,
      "utf8"
    ),
    writeFile(
      path.join(dataDir, "cli-devops-priors.json"),
      `${JSON.stringify(cliDevops, null, 2)}\n`,
      "utf8"
    )
  ]);
  return { desktopMobile, cliDevops };
}
