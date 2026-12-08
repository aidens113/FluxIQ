import type { CloudRemote } from "../../config/index.ts";

/**
 * The system ssh's arguments for one call to the remote host, before the
 * remote command: the configured key only (no agent, no other identity), the
 * configured known_hosts file only and strict host key checking, so a host
 * whose key is not in that file is refused and nothing is ever added to it;
 * never a prompt (BatchMode), never a terminal, no forwarding. A path with a
 * double quote cannot be written in an ssh option and is refused.
 */
export function sshArguments(remote: CloudRemote): string[] {
  for (const file of [remote.identityFile, remote.knownHostsFile]) {
    if (file.includes("\"")) throw new Error(`${file} has a double quote in its path, which ssh cannot read as an option; move it.`);
  }
  const knownHosts = `"${remote.knownHostsFile}"`;
  return [
    "-T",
    "-i", remote.identityFile,
    "-p", String(remote.port),
    "-l", remote.user,
    "-o", "BatchMode=yes",
    "-o", "IdentitiesOnly=yes",
    "-o", "IdentityAgent=none",
    "-o", "StrictHostKeyChecking=yes",
    "-o", `UserKnownHostsFile=${knownHosts}`,
    "-o", `GlobalKnownHostsFile=${knownHosts}`,
    "-o", "UpdateHostKeys=no",
    "-o", "ForwardAgent=no",
    "-o", "ForwardX11=no",
    "-o", "ClearAllForwardings=yes",
    "-o", "ServerAliveInterval=15",
    "-o", "LogLevel=ERROR",
    remote.host
  ];
}
