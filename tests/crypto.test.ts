// Cryptographic primitives and the protected-message format for the classical, post-quantum and hybrid
// profiles: round trips, and rejection of tampered ciphertext, invalid signatures, replays and unknown,
// revoked or restricted identities.

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, test } from 'node:test';
import type { CryptoProfileId, ScenarioIdentity } from '../shared/domain.ts';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  detectCryptoCapabilities,
  establishSessionKeys,
  generateKeyEstablishmentKeyPair,
  secureRandomBytes,
  signBytes,
  verifySignature,
} from '../server/cryptography/primitives.ts';
import { establishSession, protectMessage, type ReplayWindow, verifyProtectedMessage, type Session } from '../server/cryptography/protectedMessage.ts';
import { IdentityRegistry } from '../server/security/identity.ts';

const capabilities = detectCryptoCapabilities();
const profiles: CryptoProfileId[] = capabilities.postQuantum ? ['classical', 'post-quantum', 'hybrid'] : ['classical'];

const identities: ScenarioIdentity[] = [
  { id: 'id-terminal', nodeId: 'ut', status: 'trusted', permittedServiceIds: ['svc'] },
  { id: 'id-server', nodeId: 'srv', status: 'trusted', permittedServiceIds: [] },
  { id: 'id-restricted', nodeId: 'x', status: 'restricted', permittedServiceIds: [] },
];

function setup(profile: CryptoProfileId) {
  const registry = new IdentityRegistry(profile, identities);
  const session = establishSession(registry, 'sess-1', 'id-terminal', 'id-server');
  const sessions = new Map<string, Session>([[session.id, session]]);
  const context = { recipientIdentityId: 'id-server', registry, sessions, replayWindows: new Map<string, ReplayWindow>() };
  const signer = registry.get('id-terminal');
  assert.ok(signer);
  const send = (payload = 'telemetry frame') =>
    protectMessage(
      session,
      signer,
      { messageId: 'm', senderId: 'id-terminal', recipientId: 'id-server', serviceId: 'svc', createdAtSimMs: 0, payloadType: 'text' },
      Buffer.from(payload),
    );
  return { registry, session, sessions, context, send };
}

describe('primitives', () => {
  test('runtime reports capabilities', () => {
    assert.equal(capabilities.classical, true);
    if (!capabilities.postQuantum) console.log(`post-quantum skipped: ${capabilities.postQuantumReason}`);
  });

  test('AES-256-GCM round trip and tag rejection', () => {
    const key = secureRandomBytes(32);
    const nonce = secureRandomBytes(12);
    const aad = Buffer.from('header');
    const ciphertext = aesGcmEncrypt(key, nonce, Buffer.from('hello'), aad);
    assert.equal(aesGcmDecrypt(key, nonce, ciphertext, aad)?.toString(), 'hello');
    const tampered = Buffer.from(ciphertext);
    tampered[0] = (tampered[0] ?? 0) ^ 1;
    assert.equal(aesGcmDecrypt(key, nonce, tampered, aad), null);
    assert.equal(aesGcmDecrypt(key, nonce, ciphertext, Buffer.from('other')), null);
  });

  test('Ed25519 sign/verify', () => {
    const keys = generateKeyPairSync('ed25519');
    const signature = signBytes(keys.privateKey, Buffer.from('data'));
    assert.equal(signature.length, 64);
    assert.equal(verifySignature(keys.publicKey, Buffer.from('data'), signature), true);
    assert.equal(verifySignature(keys.publicKey, Buffer.from('datA'), signature), false);
  });

  test('X25519 agreement derives identical keys', () => {
    const a = generateKeyEstablishmentKeyPair('classical');
    const b = generateKeyEstablishmentKeyPair('classical');
    const keys = establishSessionKeys('classical', 's', 'a', 'b', a, b);
    assert.ok(keys.senderKey.equals(keys.recipientKey));
    assert.equal(keys.senderKey.length, 32);
  });

  test('ML-KEM-768 encapsulation/decapsulation and ML-DSA-65 sign/verify', { skip: !capabilities.postQuantum && capabilities.postQuantumReason }, () => {
    const a = generateKeyEstablishmentKeyPair('post-quantum');
    const b = generateKeyEstablishmentKeyPair('post-quantum');
    const keys = establishSessionKeys('post-quantum', 's', 'a', 'b', a, b);
    assert.ok(keys.senderKey.equals(keys.recipientKey));
    assert.equal(keys.keyEstablishmentMessageBytes, 1088);
    const dsa = generateKeyPairSync('ml-dsa-65');
    const signature = signBytes(dsa.privateKey, Buffer.from('x'));
    assert.equal(signature.length, 3309);
    assert.equal(verifySignature(dsa.publicKey, Buffer.from('x'), signature), true);
    assert.equal(verifySignature(dsa.publicKey, Buffer.from('y'), signature), false);
  });
});

for (const profile of profiles) {
  describe(`protected message (${profile})`, () => {
    test('genuine message is accepted and decrypts', () => {
      const { context, send } = setup(profile);
      const message = send('telemetry frame');
      assert.ok(!message.bytes.includes(Buffer.from('telemetry frame')), 'plaintext must not appear in bytes');
      const result = verifyProtectedMessage(message.bytes, context);
      assert.equal(result.accepted, true, result.reason);
      assert.equal(result.plaintext?.toString(), 'telemetry frame');
    });

    test('modified ciphertext is rejected', () => {
      const { context, send } = setup(profile);
      const bytes = Buffer.from(send().bytes);
      const index = bytes.length - 200;
      bytes[index] = (bytes[index] ?? 0) ^ 0xff;
      const result = verifyProtectedMessage(bytes, context);
      assert.equal(result.accepted, false);
      assert.match(result.reason, /Signature|format/);
    });

    test('invalid signature is rejected', () => {
      const { context, send } = setup(profile);
      const bytes = Buffer.from(send().bytes);
      const last = bytes.length - 1;
      bytes[last] = (bytes[last] ?? 0) ^ 0x01;
      const result = verifyProtectedMessage(bytes, context);
      assert.equal(result.accepted, false);
      assert.match(result.reason, /^Signature/);
    });

    test('replay is rejected', () => {
      const { context, send } = setup(profile);
      const message = send();
      assert.equal(verifyProtectedMessage(message.bytes, context).accepted, true);
      const replay = verifyProtectedMessage(message.bytes, context);
      assert.equal(replay.accepted, false);
      assert.match(replay.reason, /^Replay/);
    });

    test('unknown identity is rejected', () => {
      const { context, session } = setup(profile);
      const outsider = new IdentityRegistry(profile, [{ id: 'id-outsider', nodeId: 'evil', status: 'trusted', permittedServiceIds: ['svc'] }]).get(
        'id-outsider',
      );
      assert.ok(outsider);
      const forged = protectMessage(
        session,
        outsider,
        { messageId: 'f', senderId: 'id-outsider', recipientId: 'id-server', serviceId: 'svc', createdAtSimMs: 0, payloadType: 'text' },
        Buffer.from('x'),
      );
      const result = verifyProtectedMessage(forged.bytes, context);
      assert.equal(result.accepted, false);
      assert.match(result.reason, /^Sender identity registered/);
    });

    test('revoked identity is rejected', () => {
      const { context, send, registry } = setup(profile);
      const message = send();
      registry.setStatus('id-terminal', 'revoked');
      const result = verifyProtectedMessage(message.bytes, context);
      assert.equal(result.accepted, false);
      assert.match(result.reason, /^Credential status/);
    });

    test('valid signature from a restricted identity is still refused by policy', () => {
      const { context, session, registry } = setup(profile);
      const restricted = registry.get('id-restricted');
      assert.ok(restricted);
      const message = protectMessage(
        session,
        restricted,
        { messageId: 'r', senderId: 'id-restricted', recipientId: 'id-server', serviceId: 'svc', createdAtSimMs: 0, payloadType: 'text' },
        Buffer.from('x'),
      );
      const result = verifyProtectedMessage(message.bytes, context);
      assert.equal(result.accepted, false);
    });
  });
}

describe('hybrid profile specifics', { skip: !capabilities.postQuantum && 'post-quantum unavailable' }, () => {
  test('both halves must verify: stripping or swapping the ML-DSA half is rejected', async () => {
    const { generateSignatureKeyPair, signWith, verifyWith } = await import('../server/cryptography/primitives.ts');
    const keys = generateSignatureKeyPair('hybrid');
    const other = generateSignatureKeyPair('hybrid');
    const data = Buffer.from('MINERVA hybrid test');
    const signature = signWith(keys, data);
    assert.ok(verifyWith(keys, data, signature));
    const primaryLength = signature.readUInt16BE(0);
    assert.equal(primaryLength, 64, 'Ed25519 half');
    assert.ok(signature.length > 3300, 'ML-DSA-65 half present');
    assert.equal(verifyWith(keys, data, signature.subarray(0, 2 + primaryLength)), false, 'classical half alone');
    const forged = Buffer.concat([signature.subarray(0, 2 + primaryLength), signWith(other, data).subarray(2 + 64)]);
    assert.equal(verifyWith(keys, data, forged), false, 'foreign ML-DSA half');
  });

  test('key establishment combines X25519 and ML-KEM-768 (both parties derive the same key)', async () => {
    const { establishSessionKeys, generateKeyEstablishmentKeyPair } = await import('../server/cryptography/primitives.ts');
    const keys = establishSessionKeys('hybrid', 's', 'a', 'b', generateKeyEstablishmentKeyPair('hybrid'), generateKeyEstablishmentKeyPair('hybrid'));
    assert.ok(keys.senderKey.equals(keys.recipientKey));
    assert.equal(keys.keyEstablishmentMessageBytes, 32 + 1088);
  });
});
