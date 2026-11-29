// MINERVA Protected Message Format v1 (application layer).
//
//   magic "MNRV" | version u8 | profile u8 | headerLength u16 | header (UTF-8 JSON, fixed field order)
//   | nonce (12) | ciphertextLength u32 | AES-256-GCM ciphertext‖tag | signatureLength u16 | signature
//
// AAD for AES-GCM = magic … header. The signature covers every byte before
// signatureLength (header, nonce and ciphertext). Mutable routing information
// (attempt id, route, hop index) lives in a separate envelope and is never part
// of the authenticated bytes, so relays can forward without plaintext access.
//
// This is a simulation message format built from standard primitives; it has
// not been reviewed as a deployment protocol.

import { performance } from 'node:perf_hooks';
import type { CryptoProfileId, MessageHeaderView, ProcessingStep, SecurityOutcome } from '../../shared/domain.ts';
import type { IdentityRecord, IdentityRegistry } from '../security/identity.ts';
import { evaluateOriginationPolicy } from '../security/identity.ts';
import {
  AES_GCM_NONCE_BYTES,
  aesGcmDecrypt,
  aesGcmEncrypt,
  establishSessionKeys,
  PROFILE_ALGORITHMS,
  secureRandomBytes,
  signWith,
  verifyWith,
} from './primitives.ts';

const MAGIC = Buffer.from('MNRV', 'ascii');
const FORMAT_VERSION = 1;
const PROFILE_CODES: Record<CryptoProfileId, number> = { classical: 1, 'post-quantum': 2, hybrid: 3 };
const REPLAY_WINDOW = 1024;

export interface ProtectedHeader {
  messageId: string;
  senderId: string;
  recipientId: string;
  sessionId: string;
  sequence: number;
  serviceId: string;
  createdAtSimMs: number;
  payloadType: string;
}

const HEADER_FIELD_ORDER: ReadonlyArray<keyof ProtectedHeader> = [
  'messageId',
  'senderId',
  'recipientId',
  'sessionId',
  'sequence',
  'serviceId',
  'createdAtSimMs',
  'payloadType',
];

function encodeHeader(header: ProtectedHeader): Buffer {
  const ordered: Record<string, string | number> = {};
  for (const field of HEADER_FIELD_ORDER) ordered[field] = header[field];
  return Buffer.from(JSON.stringify(ordered), 'utf8');
}

export interface Session {
  id: string;
  profile: CryptoProfileId;
  senderIdentityId: string;
  recipientIdentityId: string;
  senderKey: Buffer;
  recipientKey: Buffer;
  noncePrefix: Buffer;
  nextSequence: number;
  keyEstablishmentMessageBytes: number;
  establishmentMeasuredMs: number;
}

export function establishSession(registry: IdentityRegistry, sessionId: string, senderIdentityId: string, recipientIdentityId: string): Session {
  const sender = registry.get(senderIdentityId);
  const recipient = registry.get(recipientIdentityId);
  if (!sender || !recipient) throw new Error(`Cannot establish session ${sessionId}: unregistered identity`);
  const started = performance.now();
  const keys = establishSessionKeys(
    registry.profile,
    sessionId,
    senderIdentityId,
    recipientIdentityId,
    sender.keyEstablishmentKeys,
    recipient.keyEstablishmentKeys,
  );
  return {
    id: sessionId,
    profile: registry.profile,
    senderIdentityId,
    recipientIdentityId,
    senderKey: keys.senderKey,
    recipientKey: keys.recipientKey,
    noncePrefix: secureRandomBytes(4),
    nextSequence: 1,
    keyEstablishmentMessageBytes: keys.keyEstablishmentMessageBytes,
    establishmentMeasuredMs: performance.now() - started,
  };
}

function timed<T>(operation: () => T): { value: T; measuredMs: number } {
  const started = performance.now();
  const value = operation();
  return { value, measuredMs: performance.now() - started };
}

export interface ProtectResult {
  bytes: Buffer;
  header: ProtectedHeader;
  processing: ProcessingStep[];
  cryptographicOverheadBytes: number;
}

/** Encrypts and signs a payload. `signer` defaults to the session sender (fixtures may substitute). */
export function protectMessage(
  session: Session,
  signer: IdentityRecord,
  headerFields: Omit<ProtectedHeader, 'sessionId' | 'sequence'>,
  plaintext: Buffer,
): ProtectResult {
  const sequence = session.nextSequence++;
  const header: ProtectedHeader = { ...headerFields, sessionId: session.id, sequence };
  const headerBytes = encodeHeader(header);
  const prefix = Buffer.alloc(MAGIC.length + 4);
  MAGIC.copy(prefix, 0);
  prefix.writeUInt8(FORMAT_VERSION, 4);
  prefix.writeUInt8(PROFILE_CODES[session.profile], 5);
  prefix.writeUInt16BE(headerBytes.length, 6);
  const associatedData = Buffer.concat([prefix, headerBytes]);

  // Deterministic, never-repeating nonce: 4-byte random session prefix ‖ 64-bit sequence.
  const nonce = Buffer.alloc(AES_GCM_NONCE_BYTES);
  session.noncePrefix.copy(nonce, 0);
  nonce.writeBigUInt64BE(BigInt(sequence), 4);

  const algorithms = PROFILE_ALGORITHMS[session.profile];
  const encryption = timed(() => aesGcmEncrypt(session.senderKey, nonce, plaintext, associatedData));
  const lengthField = Buffer.alloc(4);
  lengthField.writeUInt32BE(encryption.value.length, 0);
  const signedBytes = Buffer.concat([associatedData, nonce, lengthField, encryption.value]);
  const signature = timed(() => signWith(signer.signatureKeys, signedBytes));
  const signatureLength = Buffer.alloc(2);
  signatureLength.writeUInt16BE(signature.value.length, 0);
  const bytes = Buffer.concat([signedBytes, signatureLength, signature.value]);

  return {
    bytes,
    header,
    processing: [
      {
        operation: `${algorithms.aead} encrypt`,
        result: 'ok',
        measuredMs: encryption.measuredMs,
        detail: `${plaintext.length} B plaintext → ${encryption.value.length} B ciphertext+tag`,
      },
      {
        operation: `${algorithms.signature} sign`,
        result: 'ok',
        measuredMs: signature.measuredMs,
        detail: `${signature.value.length} B signature over ${signedBytes.length} B`,
      },
    ],
    cryptographicOverheadBytes: bytes.length - plaintext.length,
  };
}

export interface ParsedProtectedMessage {
  profileCode: number;
  header: ProtectedHeader;
  associatedData: Buffer;
  nonce: Buffer;
  ciphertext: Buffer;
  signedBytes: Buffer;
  signature: Buffer;
}

export function parseProtectedMessage(bytes: Buffer): ParsedProtectedMessage {
  if (bytes.length < 8 || !bytes.subarray(0, 4).equals(MAGIC)) throw new Error('Bad magic');
  if (bytes.readUInt8(4) !== FORMAT_VERSION) throw new Error('Unsupported format version');
  const profileCode = bytes.readUInt8(5);
  const headerLength = bytes.readUInt16BE(6);
  let offset = 8;
  const headerEnd = offset + headerLength;
  if (headerEnd + AES_GCM_NONCE_BYTES + 4 > bytes.length) throw new Error('Truncated header');
  const headerJson: unknown = JSON.parse(bytes.subarray(offset, headerEnd).toString('utf8'));
  const header = validateHeader(headerJson);
  offset = headerEnd;
  const nonce = bytes.subarray(offset, offset + AES_GCM_NONCE_BYTES);
  offset += AES_GCM_NONCE_BYTES;
  const ciphertextLength = bytes.readUInt32BE(offset);
  offset += 4;
  if (offset + ciphertextLength + 2 > bytes.length) throw new Error('Truncated ciphertext');
  const ciphertext = bytes.subarray(offset, offset + ciphertextLength);
  offset += ciphertextLength;
  const signedBytes = bytes.subarray(0, offset);
  const signatureLength = bytes.readUInt16BE(offset);
  offset += 2;
  if (offset + signatureLength !== bytes.length) throw new Error('Signature length mismatch');
  return { profileCode, header, associatedData: bytes.subarray(0, headerEnd), nonce, ciphertext, signedBytes, signature: bytes.subarray(offset) };
}

function validateHeader(value: unknown): ProtectedHeader {
  if (typeof value !== 'object' || value === null) throw new Error('Header is not an object');
  const record = value as Record<string, unknown>;
  const text = (field: string): string => {
    const fieldValue = record[field];
    if (typeof fieldValue !== 'string') throw new Error(`Header field ${field} missing`);
    return fieldValue;
  };
  const integer = (field: string): number => {
    const fieldValue = record[field];
    if (typeof fieldValue !== 'number' || !Number.isFinite(fieldValue)) throw new Error(`Header field ${field} missing`);
    return fieldValue;
  };
  return {
    messageId: text('messageId'),
    senderId: text('senderId'),
    recipientId: text('recipientId'),
    sessionId: text('sessionId'),
    sequence: integer('sequence'),
    serviceId: text('serviceId'),
    createdAtSimMs: integer('createdAtSimMs'),
    payloadType: text('payloadType'),
  };
}

export class ReplayWindow {
  private highest = 0;
  private readonly seen = new Set<number>();

  check(sequence: number): { fresh: boolean; reason: string } {
    if (sequence <= this.highest - REPLAY_WINDOW) return { fresh: false, reason: `Sequence ${sequence} is older than the replay window` };
    if (this.seen.has(sequence)) return { fresh: false, reason: `Sequence ${sequence} already accepted` };
    return { fresh: true, reason: `Sequence ${sequence} not seen before` };
  }

  /** Only called after full verification so forged packets cannot advance the window. */
  commit(sequence: number): void {
    this.seen.add(sequence);
    if (sequence > this.highest) this.highest = sequence;
    for (const old of this.seen) if (old <= this.highest - REPLAY_WINDOW) this.seen.delete(old);
  }
}

export interface VerificationContext {
  recipientIdentityId: string;
  registry: IdentityRegistry;
  sessions: ReadonlyMap<string, Session>;
  replayWindows: Map<string, ReplayWindow>;
}

export interface VerificationResult {
  accepted: boolean;
  reason: string;
  security: SecurityOutcome[];
  processing: ProcessingStep[];
  header: ProtectedHeader | null;
  plaintext: Buffer | null;
}

const CHECK_ORDER = [
  'Message format',
  'Sender identity registered',
  'Credential status',
  'Signature',
  'Recipient binding',
  'Session binding',
  'Replay protection',
  'AEAD authentication tag',
  'Access policy',
] as const;

export function verifyProtectedMessage(bytes: Buffer, context: VerificationContext): VerificationResult {
  const security: SecurityOutcome[] = [];
  const processing: ProcessingStep[] = [];
  const finish = (accepted: boolean, reason: string, header: ProtectedHeader | null, plaintext: Buffer | null): VerificationResult => {
    for (const check of CHECK_ORDER) {
      if (!security.some((outcome) => outcome.check === check)) security.push({ check, result: 'not-reached', detail: '' });
    }
    return { accepted, reason, security, processing, header, plaintext };
  };
  const fail = (check: string, detail: string, header: ProtectedHeader | null): VerificationResult => {
    security.push({ check, result: 'failed', detail });
    return finish(false, `${check}: ${detail}`, header, null);
  };
  const pass = (check: string, detail: string): void => {
    security.push({ check, result: 'passed', detail });
  };

  let parsed: ParsedProtectedMessage;
  try {
    parsed = parseProtectedMessage(bytes);
  } catch (error) {
    return fail('Message format', error instanceof Error ? error.message : String(error), null);
  }
  const { header } = parsed;
  pass('Message format', `MNRV v${FORMAT_VERSION}, profile code ${parsed.profileCode}`);

  const sender = context.registry.get(header.senderId);
  if (!sender) return fail('Sender identity registered', `${header.senderId} is not in the identity registry`, header);
  pass('Sender identity registered', `${header.senderId} registered for node ${sender.nodeId}`);
  if (sender.status === 'revoked') return fail('Credential status', `${header.senderId} credentials are revoked`, header);
  pass('Credential status', `status ${sender.status}`);

  const algorithms = PROFILE_ALGORITHMS[context.registry.profile];
  const signatureCheck = (() => {
    const started = performance.now();
    const valid = verifyWith(sender.signatureKeys, parsed.signedBytes, parsed.signature);
    return { valid, measuredMs: performance.now() - started };
  })();
  processing.push({
    operation: `${algorithms.signature} verify`,
    result: signatureCheck.valid ? 'ok' : 'failed',
    measuredMs: signatureCheck.measuredMs,
    detail: `${parsed.signature.length} B signature`,
  });
  if (!signatureCheck.valid) return fail('Signature', `${algorithms.signature} signature does not verify against ${header.senderId}'s registered key`, header);
  pass('Signature', `${algorithms.signature} valid for ${header.senderId}`);

  if (header.recipientId !== context.recipientIdentityId)
    return fail('Recipient binding', `addressed to ${header.recipientId}, not ${context.recipientIdentityId}`, header);
  pass('Recipient binding', `bound to ${header.recipientId}`);

  const session = context.sessions.get(header.sessionId);
  if (!session || session.senderIdentityId !== header.senderId || session.recipientIdentityId !== header.recipientId) {
    return fail('Session binding', `session ${header.sessionId} is not established for ${header.senderId}>${header.recipientId}`, header);
  }
  pass('Session binding', `session ${session.id} (${algorithms.keyEstablishment}, locally provisioned)`);

  let window = context.replayWindows.get(session.id);
  if (!window) {
    window = new ReplayWindow();
    context.replayWindows.set(session.id, window);
  }
  const replay = window.check(header.sequence);
  if (!replay.fresh) return fail('Replay protection', replay.reason, header);
  pass('Replay protection', replay.reason);

  const decryptStarted = performance.now();
  const plaintext = aesGcmDecrypt(session.recipientKey, parsed.nonce, parsed.ciphertext, parsed.associatedData);
  processing.push({
    operation: `${algorithms.aead} decrypt`,
    result: plaintext ? 'ok' : 'failed',
    measuredMs: performance.now() - decryptStarted,
    detail: `${parsed.ciphertext.length} B ciphertext+tag`,
  });
  if (!plaintext) return fail('AEAD authentication tag', 'GCM tag verification failed', header);
  pass('AEAD authentication tag', 'GCM tag valid');

  const policy = evaluateOriginationPolicy(sender, header.serviceId);
  if (!policy.allowed) return fail('Access policy', policy.reason, header);
  pass('Access policy', policy.reason);

  window.commit(header.sequence);
  return finish(true, 'Accepted by application', header, plaintext);
}

export function headerView(header: ProtectedHeader, profile: CryptoProfileId): MessageHeaderView[] {
  return [
    { field: 'magic', value: 'MNRV', authenticated: true },
    { field: 'version', value: String(FORMAT_VERSION), authenticated: true },
    { field: 'profile', value: `${PROFILE_CODES[profile]} (${profile})`, authenticated: true },
    ...HEADER_FIELD_ORDER.map((field) => ({ field, value: String(header[field]), authenticated: true })),
    { field: 'nonce', value: '12 B (session prefix ‖ sequence)', authenticated: true },
  ];
}
