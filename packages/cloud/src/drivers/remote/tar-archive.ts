/** One entry of an archive: a folder, or a file and its bytes. */
export type TarEntry = { path: string; content: Uint8Array | string | null };

const BLOCK = 512;

/**
 * A POSIX tar (ustar) archive of folders and files, built in memory for the
 * small bundle the remote driver sends over SSH to the host's own `tar`.
 * Folders come before what they hold; files are mode 0644 and folders 0755,
 * owned by whoever extracts them. A path is relative, uses forward slashes,
 * has no `..`, and fits ustar's 100-byte name field (the bundle's do).
 */
export function tarArchive(entries: readonly TarEntry[], mtimeSeconds: number): Uint8Array {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const folder = entry.content === null;
    const name = folder ? `${entry.path.replace(/\/$/u, "")}/` : entry.path;
    if (name.startsWith("/") || name.split("/").includes("..") || Buffer.byteLength(name) > 100) throw new Error(`${entry.path} cannot be written to the bundle's archive.`);
    const body = folder ? Buffer.alloc(0) : Buffer.from(entry.content ?? "");
    const header = Buffer.alloc(BLOCK);
    header.write(name, 0, "utf8");
    header.write(octal(folder ? 0o755 : 0o644, 7), 100, "ascii");
    header.write(octal(0, 7), 108, "ascii");
    header.write(octal(0, 7), 116, "ascii");
    header.write(octal(body.length, 11), 124, "ascii");
    header.write(octal(mtimeSeconds, 11), 136, "ascii");
    header.write("        ", 148, "ascii");
    header.write(folder ? "5" : "0", 156, "ascii");
    header.write("ustar\u000000", 257, "ascii");
    let sum = 0;
    for (const byte of header) sum += byte;
    // Six octal digits, NUL, space: exactly the eight bytes of the field, so the type flag after it stays.
    header.write(`${octal(sum, 6)} `, 148, "ascii");
    parts.push(header, body, Buffer.alloc((BLOCK - (body.length % BLOCK)) % BLOCK));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}

/** A number as zero-padded octal digits, followed by NUL. */
function octal(value: number, digits: number): string {
  return `${value.toString(8).padStart(digits, "0")}\u0000`;
}
