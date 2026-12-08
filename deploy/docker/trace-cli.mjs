// node deploy/docker/trace-cli.mjs <standalone dir> <entry>...
//
// Run in the image's build stage, after `pnpm build`, from the repository
// root. The operator's command lines (the `fluxiq` bin's storage, backup and
// export, and the provisioning `accounts` command) are imported by no route,
// so Next's trace of the panel never follows their imports: the `@fluxiq/sdk`
// workspace link the bin imports first, the SDK's own dependencies, and
// whatever else only they need, are missing from the standalone output, and
// the bin fails to load there ("Cannot find package '@fluxiq/sdk'"). This
// traces each entry the way Next traces a route, with Next's own tracer
// (@vercel/nft, compiled into next), and copies every file it finds into the
// standalone output the way Next does: a symlink (pnpm's workspace and
// package links) is recreated as a symlink, so each package still resolves to
// the one copy the panel loads, and a file already there is left as it is.
// deploy/docker/cli-check.mjs then runs each command from the image's own
// files, so a file this misses still fails the build.

import { lstat, mkdir, copyFile, readlink, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const [standalone, ...entries] = process.argv.slice(2);
if (!standalone || entries.length === 0) {
  console.error("usage: node deploy/docker/trace-cli.mjs <standalone dir> <entry>...");
  process.exit(2);
}

const root = process.cwd();
const { nodeFileTrace } = createRequire(path.join(root, "apps/web/package.json"))("next/dist/compiled/@vercel/nft");
const { fileList } = await nodeFileTrace(entries.map((entry) => path.join(root, entry)), { base: root, processCwd: root, mixedModules: true });

/** Whether the standalone output already holds this path (a file, a folder or a link). */
async function present(target) {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

let added = 0;
for (const file of [...fileList].sort()) {
  const from = path.join(root, file);
  const to = path.join(standalone, file);
  if (await present(to)) continue;
  await mkdir(path.dirname(to), { recursive: true });
  if ((await lstat(from)).isSymbolicLink()) await symlink(await readlink(from), to);
  else await copyFile(from, to);
  added += 1;
}
console.log(`trace-cli: ${fileList.size} file(s) traced from ${entries.join(", ")}; ${added} added to ${standalone}.`);
