// Identity registry and Zero Trust access policy. A registered identity is not
// trusted for everything: every message is checked against status and the
// identity's permitted services. A valid signature proves possession of a
// registered key, not benign intent — a compromised but still-trusted endpoint
// passes these checks (see docs/THREAT_MODEL.md).

import type { CryptoProfileId, IdentityStatus, ScenarioIdentity } from '../../shared/domain.ts';
import { generateKeyEstablishmentKeyPair, generateSignatureKeyPair, type KeyPair } from '../cryptography/primitives.ts';

export interface IdentityRecord {
  id: string;
  nodeId: string;
  status: IdentityStatus;
  permittedServiceIds: ReadonlySet<string>;
  signatureKeys: KeyPair;
  keyEstablishmentKeys: KeyPair;
}

/** Holds private keys; never serialised into snapshots, logs or project exports. */
export class IdentityRegistry {
  readonly profile: CryptoProfileId;
  private readonly identities = new Map<string, IdentityRecord>();

  constructor(profile: CryptoProfileId, identities: ScenarioIdentity[]) {
    this.profile = profile;
    for (const identity of identities) {
      this.identities.set(identity.id, {
        id: identity.id,
        nodeId: identity.nodeId,
        status: identity.status,
        permittedServiceIds: new Set(identity.permittedServiceIds),
        signatureKeys: generateSignatureKeyPair(profile),
        keyEstablishmentKeys: generateKeyEstablishmentKeyPair(profile),
      });
    }
  }

  get(identityId: string): IdentityRecord | undefined {
    return this.identities.get(identityId);
  }

  setStatus(identityId: string, status: IdentityStatus): void {
    const record = this.identities.get(identityId);
    if (record) record.status = status;
  }

  statusOf(identityId: string): IdentityStatus | 'unknown' {
    return this.identities.get(identityId)?.status ?? 'unknown';
  }
}

export interface AccessDecision {
  allowed: boolean;
  reason: string;
}

export function evaluateOriginationPolicy(record: IdentityRecord | undefined, serviceId: string): AccessDecision {
  if (!record) return { allowed: false, reason: 'Identity is not registered' };
  if (record.status === 'revoked') return { allowed: false, reason: `Identity ${record.id} is revoked` };
  if (record.status === 'restricted') return { allowed: false, reason: `Identity ${record.id} is restricted` };
  if (!record.permittedServiceIds.has(serviceId)) {
    return { allowed: false, reason: `Identity ${record.id} is not permitted to originate ${serviceId}` };
  }
  return { allowed: true, reason: `Identity ${record.id} is trusted and permitted for ${serviceId}` };
}
