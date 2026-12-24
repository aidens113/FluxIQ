import { deflateRawSync, inflateRawSync } from "node:zlib";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;
const MAX_EOCD_SEARCH = 65557;

export type ZipEntryInfo = {
  readonly name: string;
  readonly compressionMethod: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
  readonly isDirectory: boolean;
};

export type ZipArchive = {
  readonly entries: readonly ZipEntryInfo[];
  listEntries(): readonly ZipEntryInfo[];
  hasEntry(name: string): boolean;
  readEntryBuffer(name: string): Buffer;
  readEntryText(name: string): string;
};

export type ZipInputFile = {
  readonly name: string;
  readonly content: string | Uint8Array;
  readonly compress?: boolean;
};

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    const byte = data[i];
    if (byte === undefined) continue;
    const tableEntry = CRC32_TABLE[(crc ^ byte) & 0xff];
    if (tableEntry === undefined) continue;
    crc = tableEntry ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function findEocdOffset(buffer: Buffer): number {
  if (buffer.length < 22) return -1;
  const minOffset = Math.max(0, buffer.length - MAX_EOCD_SEARCH);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      const commentLength = buffer.readUInt16LE(offset + 20);
      if (offset + 22 + commentLength === buffer.length) {
        return offset;
      }
    }
  }
  return -1;
}

/**
 * Zero-dependency ZIP archive reader built on Node's `node:zlib`.
 * Parses the central directory from an in-memory buffer and supports
 * stored (method 0) and raw-deflated (method 8) entries.
 */
export function openZipBuffer(data: Uint8Array): ZipArchive {
  const buffer = Buffer.isBuffer(data)
    ? data
    : Buffer.from(data.buffer, data.byteOffset, data.byteLength);

  const eocdOffset = findEocdOffset(buffer);
  if (eocdOffset < 0) {
    throw new Error("zip_reader.invalid_archive:missing_eocd");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (centralDirOffset > buffer.length) {
    throw new Error("zip_reader.invalid_archive:central_dir_out_of_bounds");
  }

  const entries: ZipEntryInfo[] = [];
  const entryMap = new Map<string, ZipEntryInfo>();
  let cursor = centralDirOffset;

  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > buffer.length) {
      throw new Error(`zip_reader.truncated_central_dir:${String(index)}`);
    }
    const signature = buffer.readUInt32LE(cursor);
    if (signature !== CENTRAL_DIR_SIGNATURE) {
      throw new Error(`zip_reader.invalid_central_dir_signature:${String(index)}`);
    }

    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + nameLength;
    if (nameEnd + extraLength + commentLength > buffer.length) {
      throw new Error(`zip_reader.truncated_entry_header:${String(index)}`);
    }

    const name = buffer.subarray(cursor + 46, nameEnd).toString("utf8");
    const info: ZipEntryInfo = {
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      isDirectory: name.endsWith("/")
    };
    entries.push(info);
    entryMap.set(name, info);

    cursor = nameEnd + extraLength + commentLength;
  }

  function readEntryBuffer(name: string): Buffer {
    const info = entryMap.get(name);
    if (info === undefined) {
      throw new Error(`zip_reader.entry_not_found:${name}`);
    }
    if (info.isDirectory) {
      return Buffer.alloc(0);
    }

    const localOffset = info.localHeaderOffset;
    if (localOffset + 30 > buffer.length) {
      throw new Error(`zip_reader.truncated_local_header:${name}`);
    }
    if (buffer.readUInt32LE(localOffset) !== LOCAL_HEADER_SIGNATURE) {
      throw new Error(`zip_reader.invalid_local_header_signature:${name}`);
    }

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + info.compressedSize;

    if (dataEnd > buffer.length) {
      throw new Error(`zip_reader.truncated_entry_payload:${name}`);
    }

    const compressedSlice = buffer.subarray(dataStart, dataEnd);
    if (info.compressionMethod === METHOD_STORED) {
      return Buffer.from(compressedSlice);
    }
    if (info.compressionMethod === METHOD_DEFLATED) {
      return inflateRawSync(compressedSlice);
    }
    throw new Error(
      `zip_reader.unsupported_compression_method:${String(info.compressionMethod)}:${name}`
    );
  }

  return {
    entries,
    listEntries: () => entries,
    hasEntry: (name: string) => entryMap.has(name),
    readEntryBuffer,
    readEntryText: (name: string) => readEntryBuffer(name).toString("utf8")
  };
}

/**
 * Builds a standards-compliant ZIP archive buffer from in-memory files
 * (supporting both stored and deflated entries). Useful for deterministic tests
 * and fixture packaging without external tools.
 */
export function createZipBuffer(files: readonly ZipInputFile[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let currentOffset = 0;

  for (const file of files) {
    const nameBytes = Buffer.from(file.name, "utf8");
    const rawBytes =
      typeof file.content === "string"
        ? Buffer.from(file.content, "utf8")
        : Buffer.from(file.content.buffer, file.content.byteOffset, file.content.byteLength);

    const useDeflate = file.compress !== false && !file.name.endsWith("/");
    const payload = useDeflate ? deflateRawSync(rawBytes) : rawBytes;
    const method = useDeflate ? METHOD_DEFLATED : METHOD_STORED;
    const crc = computeCrc32(rawBytes);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawBytes.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(CENTRAL_DIR_SIGNATURE, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawBytes.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt32LE(currentOffset, 42);

    localChunks.push(localHeader, nameBytes, payload);
    centralChunks.push(centralHeader, nameBytes);
    currentOffset += localHeader.length + nameBytes.length + payload.length;
  }

  const centralDirBuffer = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(currentOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDirBuffer, eocd]);
}
