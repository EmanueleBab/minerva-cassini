// Galileo OSNMA-style navigation message authentication with real cryptography (TESLA scheme):
//
// - A one-way key chain K_n → … → K_0 is built with SHA-256 (K_{i-1} = SHA-256(K_i)); the chain root
//   K_0 is signed with Ed25519 (stand-in for the ECDSA-signed DSM-KROOT message).
// - Every 30 s subframe i carries the navigation data, a tag MAC_i = HMAC-SHA-256(K_i, data_i) and the
//   key of the previous subframe K_{i-1} (delayed disclosure).
// - A receiver authenticates K_{i-1} by hashing it back to the last authenticated key, and only then
//   verifies the stored tag of subframe i-1. Forged data is therefore detected one subframe late — the
//   inherent detection latency of TESLA, which the engine reproduces.
//
// Simplifications (documented in MODEL_ASSUMPTIONS.md): one tag per subframe over the whole data, no
// tag truncation, no MACK/HKROOT message layout, no Merkle tree for the public key, no time-sync check.

import { createHash, createHmac, generateKeyPairSync, sign, timingSafeEqual, verify, type KeyObject } from 'node:crypto';

export const OSNMA_SUBFRAME_MS = 30_000;

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest();
const hmac = (key: Buffer, data: string) => createHmac('sha256', key).update(data).digest();

export interface OsnmaSubframe {
  index: number;
  navData: string;
  tag: Buffer;
  /** K_{index-1}; null for the first subframe. */
  disclosedKey: Buffer | null;
}

/** The genuine Galileo side: key chain, signed root, subframe generation. */
export class OsnmaBroadcaster {
  private readonly chain: Buffer[];
  readonly rootSignature: Buffer;
  readonly publicKey: KeyObject;

  constructor(seed: number, length: number) {
    // Deterministic per scenario seed so runs are reproducible; K_length is the secret chain end.
    let key = sha256(Buffer.from(`minerva-osnma-chain-${seed}`));
    const reversed = [key];
    for (let index = 0; index < length; index++) {
      key = sha256(key);
      reversed.push(key);
    }
    this.chain = reversed.reverse(); // chain[0] = K_0 (root) … chain[length] = K_length
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    this.publicKey = publicKey;
    this.rootSignature = sign(null, this.root, privateKey);
  }

  get root(): Buffer {
    return this.chain[0] ?? Buffer.alloc(32);
  }

  key(index: number): Buffer {
    const key = this.chain[index];
    if (!key) throw new Error(`OSNMA key chain exhausted at subframe ${index}`);
    return key;
  }

  subframe(index: number, navData: string): OsnmaSubframe {
    return { index, navData, tag: hmac(this.key(index), navData), disclosedKey: index > 1 ? this.key(index - 1) : null };
  }
}

/**
 * A spoofer can receive and re-broadcast the genuine disclosed keys, but cannot know K_i before it is
 * disclosed, so its tags over forged data are computed with a guessed key.
 */
export function forgeSubframe(genuine: OsnmaSubframe, forgedNavData: string): OsnmaSubframe {
  const guessedKey = sha256(Buffer.from(`spoofer-guess-${genuine.index}`));
  return { index: genuine.index, navData: forgedNavData, tag: hmac(guessedKey, forgedNavData), disclosedKey: genuine.disclosedKey };
}

export interface OsnmaVerification {
  subframeIndex: number;
  result: 'authenticated' | 'tag-mismatch' | 'key-not-authentic';
  detail: string;
}

/** Receiver side: authenticates the root once, then keys by hashing back, then delayed tags. */
export class OsnmaVerifier {
  private lastAuthenticKey: Buffer;
  private lastAuthenticIndex = 0;
  private pending: OsnmaSubframe | null = null;
  readonly rootAuthentic: boolean;

  constructor(root: Buffer, rootSignature: Buffer, publicKey: KeyObject) {
    this.rootAuthentic = verify(null, root, publicKey, rootSignature);
    this.lastAuthenticKey = root;
  }

  /** Processes a received subframe; returns the verification of the previous one once its key arrives. */
  receive(subframe: OsnmaSubframe): OsnmaVerification | null {
    const previous = this.pending;
    this.pending = subframe;
    if (!previous || !subframe.disclosedKey || previous.index !== subframe.index - 1) return null;
    if (!this.rootAuthentic) return { subframeIndex: previous.index, result: 'key-not-authentic', detail: 'chain root signature invalid' };
    // Hash the disclosed key back to the last authenticated key.
    let candidate = subframe.disclosedKey;
    const steps = previous.index - this.lastAuthenticIndex;
    for (let step = 0; step < steps; step++) candidate = sha256(candidate);
    if (steps <= 0 || !timingSafeEqual(candidate, this.lastAuthenticKey)) {
      return {
        subframeIndex: previous.index,
        result: 'key-not-authentic',
        detail: `K${previous.index} does not hash to the authenticated K${this.lastAuthenticIndex}`,
      };
    }
    this.lastAuthenticKey = subframe.disclosedKey;
    this.lastAuthenticIndex = previous.index;
    const expected = hmac(subframe.disclosedKey, previous.navData);
    return timingSafeEqual(expected, previous.tag)
      ? { subframeIndex: previous.index, result: 'authenticated', detail: `K${previous.index} authenticated via the chain; HMAC tag valid` }
      : {
          subframeIndex: previous.index,
          result: 'tag-mismatch',
          detail: `K${previous.index} authenticated via the chain; HMAC tag over the navigation data does NOT match`,
        };
  }
}
