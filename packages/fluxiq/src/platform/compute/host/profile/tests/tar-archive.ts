// Test support: a minimal ustar writer, so a test can build archives no honest export would produce
// (`../` names, absolute names, symlinks pointing out) and hand them to an import.

export type TarEntry =
  | { name: string; type: "file"; data: Buffer; mode?: number }
  | { name: string; type: "directory"; mode?: number }
  | { name: string; type: "symlink"; target: string };

function field(header: Buffer, offset: number, width: number, value: string): void {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.byteLength > width) throw new Error(`Tar field too wide: ${value}`);
  bytes.copy(header, offset);
}

function octal(header: Buffer, offset: number, width: number, value: number): void {
  field(header, offset, width, `${value.toString(8).padStart(width - 1, "0")}\0`);
}

function entryHeader(entry: TarEntry): Buffer {
  const header = Buffer.alloc(512);
  const size = entry.type === "file" ? entry.data.byteLength : 0;
  field(header, 0, 100, entry.name);
  octal(header, 100, 8, entry.type === "symlink" ? 0o777 : entry.mode ?? (entry.type === "directory" ? 0o755 : 0o644));
  octal(header, 108, 8, 0);
  octal(header, 116, 8, 0);
  octal(header, 124, 12, size);
  octal(header, 136, 12, Math.floor(Date.now() / 1000));
  header.fill(0x20, 148, 156);
  field(header, 156, 1, entry.type === "file" ? "0" : entry.type === "directory" ? "5" : "2");
  if (entry.type === "symlink") field(header, 157, 100, entry.target);
  field(header, 257, 6, "ustar\0");
  field(header, 263, 2, "00");
  let sum = 0;
  for (const byte of header) sum += byte;
  field(header, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
  return header;
}

/** The archive's bytes, entries in the given order, with its two-block end marker. */
export function tarArchive(entries: readonly TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    parts.push(entryHeader(entry));
    if (entry.type === "file") {
      parts.push(entry.data);
      const padding = (512 - (entry.data.byteLength % 512)) % 512;
      parts.push(Buffer.alloc(padding));
    }
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}
