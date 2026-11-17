import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { importSPKI, jwtVerify } from 'jose';
import { config } from '../config.js';
import { createPlaybackDetails } from './mux.js';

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
