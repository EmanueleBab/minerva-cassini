// Thin wrappers over Node's native crypto. No primitive is implemented here; we
// only select algorithms and keep key material out of anything serialisable.
// Post-quantum algorithms (ML-KEM-768, ML-DSA-65) require Node >= 24.7 built
// against OpenSSL >= 3.5; availability is detected at runtime.

import {
  createCipheriv,
  createDecipheriv,
  decapsulate,
  diffieHellman,
  encapsulate,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import type { CryptoProfileId } from '../../shared/domain.ts';

export interface CryptoCapabilities {
  runtime: string;
  openssl: string;
  classical: boolean;
  postQuantum: boolean;
  postQuantumReason: string;
}

function probe(operation: () => void): string | null {
  try {
    operation();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

let cachedCapabilities: CryptoCapabilities | null = null;

export function detectCryptoCapabilities(): CryptoCapabilities {
  if (cachedCapabilities) return cachedCapabilities;
  const classicalFailure = probe(() => {
    generateKeyPairSync('ed25519');
    generateKeyPairSync('x25519');
  });
  const postQuantumFailure = probe(() => {
    const kem = generateKeyPairSync('ml-kem-768');
    const { sharedKey, ciphertext } = encapsulate(kem.publicKey);
    if (!decapsulate(kem.privateKey, ciphertext).equals(sharedKey)) throw new Error('ML-KEM self-test mismatch');
    const dsa = generateKeyPairSync('ml-dsa-65');
    const probeMessage = Buffer.from('minerva-self-test');
    if (!verify(null, probeMessage, dsa.publicKey, sign(null, probeMessage, dsa.privateKey))) throw new Error('ML-DSA self-test failed');
  });
  cachedCapabilities = {
    runtime: process.version,
    openssl: process.versions.openssl ?? 'unknown',
    classical: classicalFailure === null,
    postQuantum: postQuantumFailure === null,
    postQuantumReason: postQuantumFailure ?? 'available',
  };
  return cachedCapabilities;
}

export interface ProfileAlgorithms {
  signature: 'Ed25519' | 'ML-DSA-65' | 'Ed25519+ML-DSA-65';
  keyEstablishment: 'X25519' | 'ML-KEM-768' | 'X25519+ML-KEM-768';
  aead: 'AES-256-GCM';
  kdf: 'HKDF-SHA-256';
}

export const PROFILE_ALGORITHMS: Record<CryptoProfileId, ProfileAlgorithms> = {
  classical: { signature: 'Ed25519', keyEstablishment: 'X25519', aead: 'AES-256-GCM', kdf: 'HKDF-SHA-256' },
  'post-quantum': { signature: 'ML-DSA-65', keyEstablishment: 'ML-KEM-768', aead: 'AES-256-GCM', kdf: 'HKDF-SHA-256' },
  hybrid: { signature: 'Ed25519+ML-DSA-65', keyEstablishment: 'X25519+ML-KEM-768', aead: 'AES-256-GCM', kdf: 'HKDF-SHA-256' },
};

/** Profiles whose protection does not rely on classical algorithms alone. */
export function isQuantumResistant(profile: CryptoProfileId): boolean {
  return profile === 'post-quantum' || profile === 'hybrid';
}

export function assertProfileAvailable(profile: CryptoProfileId): void {
  const capabilities = detectCryptoCapabilities();
  if (isQuantumResistant(profile) && !capabilities.postQuantum) {
    throw new Error(`Post-quantum profile unavailable in ${capabilities.runtime}: ${capabilities.postQuantumReason}`);
  }
  if (profile === 'classical' && !capabilities.classical) throw new Error('Classical algorithms unavailable');
}

export interface KeyPair {
  publicKey: KeyObject;
  privateKey: KeyObject;
  /** Hybrid profile: the post-quantum half (ML-DSA-65 or ML-KEM-768) next to the classical primary. */
  secondary?: KeyPair;
}

export function generateSignatureKeyPair(profile: CryptoProfileId): KeyPair {
  if (profile === 'hybrid') return { ...generateKeyPairSync('ed25519'), secondary: generateKeyPairSync('ml-dsa-65') };
  return profile === 'classical' ? generateKeyPairSync('ed25519') : generateKeyPairSync('ml-dsa-65');
}

export function generateKeyEstablishmentKeyPair(profile: CryptoProfileId): KeyPair {
  if (profile === 'hybrid') return { ...generateKeyPairSync('x25519'), secondary: generateKeyPairSync('ml-kem-768') };
  return profile === 'classical' ? generateKeyPairSync('x25519') : generateKeyPairSync('ml-kem-768');
}

export function signBytes(privateKey: KeyObject, data: Buffer): Buffer {
  return sign(null, data, privateKey);
}

export function verifySignature(publicKey: KeyObject, data: Buffer, signature: Buffer): boolean {
  try {
    return verify(null, data, publicKey, signature);
  } catch {
    // Malformed signatures (wrong length/encoding) are a verification failure, not an engine error.
    return false;
  }
}

/**
 * Signs with a (possibly composite) key. Hybrid encoding: len(u16) ‖ Ed25519 signature ‖ ML-DSA-65
 * signature; both are computed over the same bytes.
 */
export function signWith(keys: KeyPair, data: Buffer): Buffer {
  const primary = signBytes(keys.privateKey, data);
  if (!keys.secondary) return primary;
  const length = Buffer.alloc(2);
  length.writeUInt16BE(primary.length, 0);
  return Buffer.concat([length, primary, signBytes(keys.secondary.privateKey, data)]);
}

/** A hybrid signature is valid only if BOTH component signatures verify. */
export function verifyWith(keys: KeyPair, data: Buffer, signature: Buffer): boolean {
  if (!keys.secondary) return verifySignature(keys.publicKey, data, signature);
  if (signature.length < 2) return false;
  const primaryLength = signature.readUInt16BE(0);
  if (2 + primaryLength >= signature.length) return false;
  const primary = signature.subarray(2, 2 + primaryLength);
  const secondary = signature.subarray(2 + primaryLength);
  return verifySignature(keys.publicKey, data, primary) && verifySignature(keys.secondary.publicKey, data, secondary);
}

export function deriveSessionKey(sharedSecret: Buffer, sessionId: string, senderId: string, recipientId: string): Buffer {
  const info = Buffer.from(`MINERVA-v1 AES-256-GCM ${senderId}>${recipientId}`, 'utf8');
  return Buffer.from(hkdfSync('sha256', sharedSecret, Buffer.from(sessionId, 'utf8'), info, 32));
}

export interface EstablishedKeys {
  senderKey: Buffer;
  recipientKey: Buffer;
  /** Bytes a real exchange would need to transmit (ephemeral/encapsulation material). */
  keyEstablishmentMessageBytes: number;
}

/**
 * Local session provisioning. Classical: static-static X25519 agreement.
 * Post-quantum: ML-KEM-768 encapsulation to the recipient's public key.
 * Both parties derive their key independently; equality is asserted.
 * This is local provisioning — the key-establishment message is NOT carried
 * through the simulated satellite network.
 */
export function establishSessionKeys(
  profile: CryptoProfileId,
  sessionId: string,
  senderId: string,
  recipientId: string,
  sender: KeyPair,
  recipient: KeyPair,
): EstablishedKeys {
  if (profile === 'hybrid') {
    // Concatenation combiner: HKDF over X25519 shared secret ‖ ML-KEM-768 shared secret.
    if (!sender.secondary || !recipient.secondary) throw new Error('Hybrid key establishment needs composite keys');
    const classicalSender = diffieHellman({ privateKey: sender.privateKey, publicKey: recipient.publicKey });
    const classicalRecipient = diffieHellman({ privateKey: recipient.privateKey, publicKey: sender.publicKey });
    const { sharedKey, ciphertext } = encapsulate(recipient.secondary.publicKey);
    const pqRecipient = decapsulate(recipient.secondary.privateKey, ciphertext);
    const senderKey = deriveSessionKey(Buffer.concat([classicalSender, sharedKey]), sessionId, senderId, recipientId);
    const recipientKey = deriveSessionKey(Buffer.concat([classicalRecipient, pqRecipient]), sessionId, senderId, recipientId);
    if (!senderKey.equals(recipientKey)) throw new Error('Hybrid key establishment produced different keys');
    return { senderKey, recipientKey, keyEstablishmentMessageBytes: 32 + ciphertext.length };
  }
  if (profile === 'classical') {
    const senderShared = diffieHellman({ privateKey: sender.privateKey, publicKey: recipient.publicKey });
    const recipientShared = diffieHellman({ privateKey: recipient.privateKey, publicKey: sender.publicKey });
    const senderKey = deriveSessionKey(senderShared, sessionId, senderId, recipientId);
    const recipientKey = deriveSessionKey(recipientShared, sessionId, senderId, recipientId);
    if (!senderKey.equals(recipientKey)) throw new Error('X25519 agreement produced different keys');
    return { senderKey, recipientKey, keyEstablishmentMessageBytes: 32 };
  }
  const { sharedKey, ciphertext } = encapsulate(recipient.publicKey);
  const recipientShared = decapsulate(recipient.privateKey, ciphertext);
  const senderKey = deriveSessionKey(sharedKey, sessionId, senderId, recipientId);
  const recipientKey = deriveSessionKey(recipientShared, sessionId, senderId, recipientId);
  if (!senderKey.equals(recipientKey)) throw new Error('ML-KEM decapsulation produced different keys');
  return { senderKey, recipientKey, keyEstablishmentMessageBytes: ciphertext.length };
}

export const AES_GCM_NONCE_BYTES = 12;
export const AES_GCM_TAG_BYTES = 16;

export function aesGcmEncrypt(key: Buffer, nonce: Buffer, plaintext: Buffer, associatedData: Buffer): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: AES_GCM_TAG_BYTES });
  cipher.setAAD(associatedData);
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

/** Returns null when the authentication tag does not verify. */
export function aesGcmDecrypt(key: Buffer, nonce: Buffer, ciphertextWithTag: Buffer, associatedData: Buffer): Buffer | null {
  if (ciphertextWithTag.length < AES_GCM_TAG_BYTES) return null;
  const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - AES_GCM_TAG_BYTES);
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - AES_GCM_TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: AES_GCM_TAG_BYTES });
    decipher.setAAD(associatedData);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    return null;
  }
}

export function secureRandomBytes(length: number): Buffer {
  return randomBytes(length);
}
