import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { importSPKI, jwtVerify } from 'jose';
import { config } from '../config.js';
import { MuxMapping, PlaybackSession } from '../models.js';
import {
  cleanupPreviousDayMuxAssets,
  createPlaybackDetails,
  getMuxUploadConfigurationStatus,
  isMuxMappingReady
} from './mux.js';

test('signs Mux playback tokens server-side from a base64 PEM key', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  const previous = {
    keyId: config.muxSigningKeyId,
    privateKey: config.muxSigningPrivateKey,
    ttl: config.muxSignedTokenTtlSeconds
  };
  t.after(() => {
    config.muxSigningKeyId = previous.keyId;
    config.muxSigningPrivateKey = previous.privateKey;
    config.muxSignedTokenTtlSeconds = previous.ttl;
  });
  config.muxSigningKeyId = 'test-key-id';
  config.muxSigningPrivateKey = Buffer.from(privateKey).toString('base64');
  config.muxSignedTokenTtlSeconds = 600;

  const result = await createPlaybackDetails({ policy: 'signed', playbackId: 'actual-playback-id' });
  const verificationKey = await importSPKI(publicKey, 'RS256');
  const verified = await jwtVerify(result.playbackToken, verificationKey);
  assert.equal(verified.payload.sub, 'actual-playback-id');
  assert.equal(verified.payload.aud, 'v');
  assert.equal(verified.protectedHeader.kid, 'test-key-id');
});

test('public playback mappings do not receive a signed token', async () => {
  const result = await createPlaybackDetails({ policy: 'public', playbackId: 'public-playback-id' });
  assert.deepEqual(result, { playbackId: 'public-playback-id', playbackToken: null });
});

test('requires both Mux API credentials for automatic video preparation', t => {
  const previous = { id: config.muxTokenId, secret: config.muxTokenSecret };
  t.after(() => {
    config.muxTokenId = previous.id;
    config.muxTokenSecret = previous.secret;
  });
  config.muxTokenId = '';
  config.muxTokenSecret = 'test-secret';
  assert.deepEqual(getMuxUploadConfigurationStatus(), {
    configured: false,
    missing: ['MUX_TOKEN_ID']
  });
  config.muxTokenId = 'test-id';
  assert.deepEqual(getMuxUploadConfigurationStatus(), { configured: true, missing: [] });
});

test('only mappings with a playback ID and no preparation error are ready', () => {
  assert.equal(isMuxMappingReady({ playbackId: 'ready-id', status: 'ready' }), true);
  assert.equal(isMuxMappingReady({ playbackId: 'legacy-id' }), true);
  assert.equal(isMuxMappingReady({ status: 'uploading' }), false);
  assert.equal(isMuxMappingReady({ playbackId: 'failed-id', status: 'error' }), false);
  assert.equal(isMuxMappingReady({ playbackId: 'deleted-id', status: 'deleted' }), false);
});

test('daily cleanup deletes a previous-day asset by course and lesson only when not active', async t => {
  const originals = {
    find: PlaybackSession.find,
    exists: PlaybackSession.exists,
    findOne: MuxMapping.findOne,
    findOneAndUpdate: MuxMapping.findOneAndUpdate,
    updateOne: MuxMapping.updateOne,
    fetch: globalThis.fetch
  };
  const calls = [];
  PlaybackSession.find = filter => {
    calls.push(['sessions', filter]);
    return { select: () => ({ lean: async () => [{ courseId: 'course-a', lessonId: 'lesson-a' }] }) };
  };
  PlaybackSession.exists = async filter => {
    calls.push(['active', filter]);
    return null;
  };
  MuxMapping.findOne = async filter => {
    calls.push(['mapping', filter]);
    return { assetId: 'asset-a', playbackId: 'playback-a', status: 'ready' };
  };
  MuxMapping.findOneAndUpdate = async (filter, update) => {
    calls.push(['claim', filter, update]);
    return { assetId: 'asset-a' };
  };
  MuxMapping.updateOne = async (filter, update) => calls.push(['update', filter, update]);
  globalThis.fetch = async (url, options) => {
    calls.push(['delete', url, options.method]);
    return new Response(null, { status: 204 });
  };
  t.after(() => {
    PlaybackSession.find = originals.find;
    PlaybackSession.exists = originals.exists;
    MuxMapping.findOne = originals.findOne;
    MuxMapping.findOneAndUpdate = originals.findOneAndUpdate;
    MuxMapping.updateOne = originals.updateOne;
    globalThis.fetch = originals.fetch;
  });

  assert.equal(await cleanupPreviousDayMuxAssets(new Date('2026-01-02T00:00:00.000Z')), 1);
  assert.deepEqual(calls[0], ['sessions', { localDate: '2026-01-01', watchedSeconds: { $gt: 0 } }]);
  assert.deepEqual(calls[1], ['mapping', { courseId: 'course-a', lessonId: 'lesson-a' }]);
  assert.deepEqual(calls.find(call => call[0] === 'active')[1], {
    courseId: 'course-a',
    lessonId: 'lesson-a',
    completedAt: null,
    releasedAt: null
  });
  assert.deepEqual(calls.find(call => call[0] === 'delete').slice(1), [
    'https://api.mux.com/video/v1/assets/asset-a',
    'DELETE'
  ]);
  assert.deepEqual(calls.at(-1)[2], {
    $set: { status: 'deleted' },
    $unset: { assetId: '', playbackId: '' }
  });
});

test('daily cleanup preserves assets used by an active playback session', async t => {
  const originals = {
    find: PlaybackSession.find,
    exists: PlaybackSession.exists,
    findOne: MuxMapping.findOne,
    findOneAndUpdate: MuxMapping.findOneAndUpdate,
    updateOne: MuxMapping.updateOne,
    fetch: globalThis.fetch
  };
  const updates = [];
  PlaybackSession.find = () => ({
    select: () => ({ lean: async () => [{ courseId: 'course-a', lessonId: 'lesson-a' }] })
  });
  PlaybackSession.exists = async () => ({ _id: 'active-session' });
  MuxMapping.findOne = async () => ({ assetId: 'asset-a', playbackId: 'playback-a', status: 'ready' });
  MuxMapping.findOneAndUpdate = async () => ({ assetId: 'asset-a' });
  MuxMapping.updateOne = async (...args) => updates.push(args);
  globalThis.fetch = async () => assert.fail('An active lesson asset must not be deleted.');
  t.after(() => {
    PlaybackSession.find = originals.find;
    PlaybackSession.exists = originals.exists;
    MuxMapping.findOne = originals.findOne;
    MuxMapping.findOneAndUpdate = originals.findOneAndUpdate;
    MuxMapping.updateOne = originals.updateOne;
    globalThis.fetch = originals.fetch;
  });

  assert.equal(await cleanupPreviousDayMuxAssets(new Date('2026-01-02T00:00:00.000Z')), 0);
  assert.equal(updates[0][1].$set.status, 'ready');
});
