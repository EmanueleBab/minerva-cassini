// Real Copernicus CSV catalogue carried through the simulated satellite network in protected chunks,
// reassembled and verified at the destination (spec EO-01…EO-03, VAL-10).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { evaluateContracts } from '../server/assurance/contracts.ts';
import { emptyDatasets, type LoadedDatasets } from '../server/data/datasets.ts';
import { createDefaultScenario } from '../server/scenarios/defaultScenario.ts';
import { chunkCount, chunkOf, decodeFileChunk, encodeFileChunk, FileReassembler } from '../server/simulation/fileTransfer.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';

const directory = join(import.meta.dirname, 'fixtures/real/catalogue');
const fileName = 'S6A_20261121_COPERNICUS_catalogue_20261129.csv';
const original = readFileSync(join(directory, fileName));
const published =
  readFileSync(join(directory, `${fileName}.sha256`), 'utf8')
    .trim()
    .split(/\s+/)[0] ?? '';

function withCatalogue(bytes: Buffer): LoadedDatasets {
  const calculated = createHash('sha256').update(bytes).digest('hex');
  return { ...emptyDatasets(), catalogue: { fileName, bytes, publishedSha256: published, calculatedSha256: calculated, matches: calculated === published } };
}

function runWith(datasets: LoadedDatasets, seconds = 300) {
  const engine = new SimulationEngine(createDefaultScenario(emptyDatasets()), { datasets });
  engine.runUntil(seconds * 1000);
  const bulk = evaluateContracts(engine).find((assessment) => assessment.serviceId === 'SVC-BULK');
  const integrity = bulk?.requirements.find((requirement) => requirement.requirement.kind === 'requiredFileIntegrity');
  return { engine, integrity };
}

describe('Copernicus catalogue file transfer', () => {
  test('the fixture is the genuine file: SHA-256 of the bytes equals the published sha256_hash', () => {
    assert.equal(original.length, 67_543);
    assert.equal(createHash('sha256').update(original).digest('hex'), published);
  });

  test('chunk framing round-trips and reassembly restores the exact bytes in any order', () => {
    const count = chunkCount(original.length, 65_536);
    assert.equal(count, 2);
    const header = (index: number) => ({ fileName, transferId: 'T1', index, count, totalBytes: original.length, publishedSha256: published });
    const reassembler = new FileReassembler();
    assert.equal(reassembler.add(header(1), chunkOf(original, 1, 65_536), 'M2', 1), null);
    const decoded = decodeFileChunk(encodeFileChunk(header(0), chunkOf(original, 0, 65_536)));
    assert.ok(decoded);
    const done = reassembler.add(decoded.header, decoded.chunk, 'M1', 2);
    assert.equal(done?.matchesPublished, true);
    assert.ok(reassembler.bytesOf('T1')?.equals(original));
    assert.equal(decodeFileChunk(Buffer.from('not a chunk')), null);
  });

  test('the real bytes cross the satellite network encrypted and are verified at the destination', () => {
    const { engine, integrity } = runWith(withCatalogue(original));
    const transfers = engine.fileTransfers();
    const completed = transfers.filter((transfer) => transfer.completedAtMs !== null);
    assert.ok(completed.length >= 3, `${completed.length} complete transfers`);
    assert.ok(completed.every((transfer) => transfer.matchesPublished === true));
    assert.equal(integrity?.status, 'Passed');
    const bulk = engine.allMessages().filter((message) => message.serviceId === 'SVC-BULK' && message.status === 'accepted');
    assert.ok(
      bulk.some((message) => message.attempts.at(-1)?.routeLinkIds.some((id) => id.startsWith('sl:'))),
      'carried over a satellite link',
    );
    const plaintextMarker = Buffer.from('S6A_P4_2__LR').toString('hex');
    assert.ok(
      bulk.every((message) => !message.bytesHex.includes(plaintextMarker)),
      'relays only see ciphertext',
    );
    const verified = bulk.flatMap((message) => engine.traceFor(message.id)).filter((event) => event.kind === 'file-verified');
    assert.equal(verified.length, completed.length);
  });

  test('a modified local file is refused at ingestion and the requirement fails', () => {
    const modified = Buffer.from(original);
    modified[100] = (modified[100] ?? 0) ^ 0x01;
    const { engine, integrity } = runWith(withCatalogue(modified), 120);
    const bulk = engine.allMessages().filter((message) => message.serviceId === 'SVC-BULK');
    assert.ok(bulk.length > 0 && bulk.every((message) => message.status === 'blocked' && /Ingestion integrity check failed/.test(message.statusReason)));
    assert.equal(engine.fileTransfers().length, 0);
    assert.equal(integrity?.status, 'Failed');
  });

  test('without the catalogue the payload is labelled synthetic and integrity is Unknown', () => {
    const { engine, integrity } = runWith(emptyDatasets(), 60);
    const first = engine.allMessages().find((message) => message.serviceId === 'SVC-BULK');
    assert.ok(first?.processing.some((step) => /synthetic placeholder payload/.test(step.detail)));
    assert.equal(integrity?.status, 'Unknown');
  });
});
