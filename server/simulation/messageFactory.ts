// Builds the bytes of a protected message for a service send, including the
// controlled cybersecurity fixtures. Fixtures modify only locally generated
// test messages inside the simulation; nothing leaves the process.

import type { FixtureKind, ProcessingStep, ServiceFlow } from '../../shared/domain.ts';
import { establishSession, parseProtectedMessage, protectMessage, type ProtectedHeader, type Session } from '../cryptography/protectedMessage.ts';
import { IdentityRegistry, type IdentityRecord } from '../security/identity.ts';

export const FIXTURE_IDENTITIES = {
  unknownIdentity: 'id-unregistered-endpoint',
  revokedIdentity: 'id-legacy-terminal',
  restrictedIdentity: 'id-guest-terminal',
} as const;

export interface BuiltMessage {
  bytes: Buffer;
  header: ProtectedHeader;
  processing: ProcessingStep[];
  cryptographicOverheadBytes: number;
  fixtureNote: string | null;
  signerIdentityId: string;
}

export interface MessageFactoryState {
  registry: IdentityRegistry;
  sessions: Map<string, Session>;
  /** Separate registry holding keys of an endpoint the recipient has never registered. */
  outsiderRegistry: IdentityRegistry;
  lastAcceptedBytesByService: Map<string, Buffer>;
}

export function sessionFor(state: MessageFactoryState, senderIdentityId: string, recipientIdentityId: string): Session {
  const sessionId = `S-${senderIdentityId}>${recipientIdentityId}`;
  let session = state.sessions.get(sessionId);
  if (!session) {
    session = establishSession(state.registry, sessionId, senderIdentityId, recipientIdentityId);
    state.sessions.set(sessionId, session);
  }
  return session;
}

/** Deterministic application payload of the configured size. */
export function applicationPayload(service: ServiceFlow, messageId: string, simTimeMs: number): Buffer {
  const text = JSON.stringify({ service: service.id, message: messageId, simTimeMs });
  const payload = Buffer.alloc(Math.max(service.payloadBytes, Buffer.byteLength(text)), 0x20);
  payload.write(text, 0, 'utf8');
  return payload;
}

function flipByte(bytes: Buffer, index: number): Buffer {
  const copy = Buffer.from(bytes);
  const position = Math.max(0, Math.min(copy.length - 1, index));
  copy[position] = (copy[position] ?? 0) ^ 0x5a;
  return copy;
}

export function buildMessage(
  state: MessageFactoryState,
  service: ServiceFlow,
  messageId: string,
  simTimeMs: number,
  fixture: FixtureKind | null,
  /** Real content (e.g. a framed file chunk) replacing the synthetic application payload. */
  content: { plaintext: Buffer; payloadType: string } | null = null,
): BuiltMessage {
  const plaintext = content?.plaintext ?? applicationPayload(service, messageId, simTimeMs);
  const headerFields = (senderId: string) => ({
    messageId,
    senderId,
    recipientId: service.recipientIdentityId,
    serviceId: service.id,
    createdAtSimMs: simTimeMs,
    payloadType: content?.payloadType ?? 'application/octet-stream',
  });

  if (fixture === 'replay') {
    const previous = state.lastAcceptedBytesByService.get(service.id);
    if (previous) {
      return {
        bytes: Buffer.from(previous),
        header: { ...headerFields(service.senderIdentityId), sessionId: '(replayed)', sequence: -1 },
        processing: [
          { operation: 'Replay fixture', result: 'ok', measuredMs: 0, detail: 'Re-sends the bytes of the most recently accepted message unchanged' },
        ],
        cryptographicOverheadBytes: previous.length - service.payloadBytes,
        fixtureNote: 'Captured, previously accepted message re-injected unchanged',
        signerIdentityId: service.senderIdentityId,
      };
    }
    // Nothing captured yet: fall through and send a normal message, noting why.
  }

  let signer: IdentityRecord | undefined;
  let senderId: string = service.senderIdentityId;
  let session: Session;
  if (fixture === 'unknownIdentity') {
    senderId = FIXTURE_IDENTITIES.unknownIdentity;
    signer = state.outsiderRegistry.get(senderId);
    session = sessionFor(state, service.senderIdentityId, service.recipientIdentityId);
  } else if (fixture === 'revokedIdentity' || fixture === 'restrictedIdentity') {
    senderId = FIXTURE_IDENTITIES[fixture];
    signer = state.registry.get(senderId);
    session = sessionFor(state, senderId, service.recipientIdentityId);
  } else {
    signer = state.registry.get(service.senderIdentityId);
    session = sessionFor(state, service.senderIdentityId, service.recipientIdentityId);
  }
  if (!signer) throw new Error(`No signing identity ${senderId} for ${service.id}`);

  const result = protectMessage(session, signer, headerFields(senderId), plaintext);
  let bytes = result.bytes;
  let fixtureNote: string | null = null;
  if (fixture === 'tamperedCiphertext') {
    const parsed = parseProtectedMessage(bytes);
    bytes = flipByte(bytes, parsed.ciphertext.byteOffset - bytes.byteOffset + Math.floor(parsed.ciphertext.length / 2));
    fixtureNote = 'One ciphertext byte modified after signing (simulated in-path modification)';
  } else if (fixture === 'invalidSignature') {
    bytes = flipByte(bytes, bytes.length - 1);
    fixtureNote = 'Final signature byte modified';
  } else if (fixture === 'unknownIdentity') {
    fixtureNote = 'Signed by an endpoint whose key is not in the recipient registry';
  } else if (fixture === 'revokedIdentity') {
    fixtureNote = 'Signed with valid keys of an identity whose credentials are revoked';
  } else if (fixture === 'restrictedIdentity') {
    fixtureNote = 'Validly signed by a registered but restricted identity';
  } else if (fixture === 'replay') {
    fixtureNote = 'Replay fixture requested before any message was accepted; a fresh message was sent instead';
  }
  return {
    bytes,
    header: result.header,
    processing: result.processing,
    cryptographicOverheadBytes: result.cryptographicOverheadBytes,
    fixtureNote,
    signerIdentityId: senderId,
  };
}

export function createOutsiderRegistry(profile: IdentityRegistry['profile']): IdentityRegistry {
  return new IdentityRegistry(profile, [{ id: FIXTURE_IDENTITIES.unknownIdentity, nodeId: 'external', status: 'trusted', permittedServiceIds: [] }]);
}
