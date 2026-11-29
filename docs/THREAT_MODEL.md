# Threat model and message security

## MINERVA Protected Message Format v1
`MNRV | ver | profile | headerLen | header(JSON: messageId, senderId, recipientId, sessionId,
sequence, serviceId, createdAtSimMs, payloadType) | nonce(12) | ctLen | AES-256-GCM ct‖tag | sigLen | sig`

- AAD = everything up to the header; signature (Ed25519 or ML-DSA-65) over header, nonce and ciphertext.
- Nonce = 4-byte random session prefix ‖ 64-bit sequence (never repeats within a session).
- Routing envelope (attempt, route, hop) is separate, mutable and unauthenticated; relays forward
  bytes without keys.
- Simulation format from standard primitives; **not a reviewed deployment protocol.**

## Destination checks (in order)
Format → sender registered → credential status → signature → recipient binding → session binding →
replay window (1024, committed only after full verification) → AEAD tag → access policy.

## In scope
Modified data in transit, forged/invalid signatures, replay, unregistered endpoints, revoked
credentials, registered-but-restricted identities, timing-reference loss, gateway/backhaul/site failures.

## Out of scope / limits
- A compromised endpoint that holds valid keys and is trusted for a service is accepted: a valid
  signature proves key possession, not benign intent.
- No traffic analysis, DoS against queues, side channels, key compromise recovery or rekeying.
- No real RF interference, interception, exploitation or satellite control — all incidents are
  synthetic and in-process.
- Private keys and session keys never leave the server process: not in snapshots, logs, traces or
  project files (keys are regenerated per run).
