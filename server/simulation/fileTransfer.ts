// Chunked transfer of a real file (the Copernicus CSV catalogue) through the simulated satellite
// network. Each chunk travels as the plaintext of an ordinary protected message, so it is encrypted,
// signed, routed, verified and replay-checked like any other traffic. The destination reassembles
// accepted chunks and checks the reconstructed bytes against the publisher's SHA-256.
//
// Plaintext framing (inside AES-256-GCM, therefore authenticated end to end):
//   "MNRVFILE" (8 B) | header length (uint32 BE) | header JSON (UTF-8) | chunk bytes

import { createHash } from 'node:crypto';

export const FILE_CHUNK_MAGIC = Buffer.from('MNRVFILE', 'latin1');
export const FILE_CHUNK_PAYLOAD_TYPE = 'application/vnd.minerva.file-chunk';

export interface FileChunkHeader {
  fileName: string;
  transferId: string;
  index: number;
  count: number;
  totalBytes: number;
  publishedSha256: string;
}

export function chunkCount(totalBytes: number, chunkBytes: number): number {
  return Math.max(1, Math.ceil(totalBytes / chunkBytes));
}

export function chunkOf(file: Buffer, index: number, chunkBytes: number): Buffer {
  return file.subarray(index * chunkBytes, Math.min(file.length, (index + 1) * chunkBytes));
}

export function encodeFileChunk(header: FileChunkHeader, chunk: Buffer): Buffer {
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  return Buffer.concat([FILE_CHUNK_MAGIC, length, json, chunk]);
}

export function decodeFileChunk(plaintext: Buffer): { header: FileChunkHeader; chunk: Buffer } | null {
  if (plaintext.length < 12 || !plaintext.subarray(0, 8).equals(FILE_CHUNK_MAGIC)) return null;
  const length = plaintext.readUInt32BE(8);
  if (12 + length > plaintext.length) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintext.subarray(12, 12 + length).toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const { fileName, transferId, index, count, totalBytes, publishedSha256 } = record;
  if (
    typeof fileName !== 'string' ||
    typeof transferId !== 'string' ||
    typeof index !== 'number' ||
    typeof count !== 'number' ||
    typeof totalBytes !== 'number' ||
    typeof publishedSha256 !== 'string' ||
    !Number.isInteger(index) ||
    !Number.isInteger(count) ||
    index < 0 ||
    index >= count
  )
    return null;
  return { header: { fileName, transferId, index, count, totalBytes, publishedSha256 }, chunk: plaintext.subarray(12 + length) };
}

export interface FileTransferRecord {
  transferId: string;
  fileName: string;
  chunkCount: number;
  chunksReceived: number;
  totalBytes: number;
  messageIds: string[];
  firstChunkAtMs: number;
  completedAtMs: number | null;
  /** SHA-256 of the reassembled bytes; null until complete. */
  calculatedSha256: string | null;
  /** Digest published by the Copernicus CSV Catalogue API (`sha256_hash`). */
  publishedSha256: string;
  /** Reassembled digest equals the published one (null until complete). */
  matchesPublished: boolean | null;
}

/** Destination-side reassembly of accepted chunks. */
export class FileReassembler {
  /** Chunks received so far, per transfer, by chunk index. */
  private readonly chunks = new Map<string, Map<number, Buffer>>();
  private readonly records = new Map<string, FileTransferRecord>();
  private readonly reassembled = new Map<string, Buffer>();

  /** Adds an accepted chunk; returns the record when this chunk completes the file. */
  add(header: FileChunkHeader, chunk: Buffer, messageId: string, atMs: number): FileTransferRecord | null {
    let record = this.records.get(header.transferId);
    if (!record) {
      record = {
        transferId: header.transferId,
        fileName: header.fileName,
        chunkCount: header.count,
        chunksReceived: 0,
        totalBytes: header.totalBytes,
        messageIds: [],
        firstChunkAtMs: atMs,
        completedAtMs: null,
        calculatedSha256: null,
        publishedSha256: header.publishedSha256,
        matchesPublished: null,
      };
      this.records.set(header.transferId, record);
      this.chunks.set(header.transferId, new Map());
    }
    const parts = this.chunks.get(header.transferId);
    if (!parts || record.completedAtMs !== null || parts.has(header.index)) return null;
    parts.set(header.index, Buffer.from(chunk));
    record.chunksReceived = parts.size;
    record.messageIds.push(messageId);
    if (parts.size < record.chunkCount) return null;
    const bytes = Buffer.concat([...Array(record.chunkCount).keys()].map((index) => parts.get(index) ?? Buffer.alloc(0)));
    record.completedAtMs = atMs;
    record.calculatedSha256 = createHash('sha256').update(bytes).digest('hex');
    record.matchesPublished = bytes.length === record.totalBytes && record.calculatedSha256 === record.publishedSha256;
    this.reassembled.set(header.transferId, bytes);
    return record;
  }

  /** Reassembled bytes of a completed transfer (for the destination's byte-for-byte comparison). */
  bytesOf(transferId: string): Buffer | undefined {
    return this.reassembled.get(transferId);
  }

  /** Every transfer seen so far, complete or not. */
  all(): FileTransferRecord[] {
    return [...this.records.values()];
  }
}
