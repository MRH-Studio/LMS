import { createPrivateKey } from 'node:crypto';
import { importJWK, SignJWT } from 'jose';
import { config } from '../config.js';
import { HttpError } from '../errors.js';

export function getMuxConfigurationStatus() {
  const missing = [];
  if (!config.muxSigningKeyId) missing.push('MUX_SIGNING_KEY_ID');
  if (!config.muxSigningPrivateKey) missing.push('MUX_SIGNING_PRIVATE_KEY');
  return { configured: missing.length === 0, missing };
}

export async function createPlaybackDetails(mapping) {
  if (mapping.policy === 'public') {
    return { playbackId: mapping.playbackId, playbackToken: null };
  }
  const status = getMuxConfigurationStatus();
  if (!status.configured) {
    throw new HttpError(503, `Signed Mux playback is not configured. Missing: ${status.missing.join(', ')}.`);
  }
  const configuredKey = config.muxSigningPrivateKey.trim();
  const pem = configuredKey.includes('-----BEGIN')
    ? configuredKey.replaceAll('\\n', '\n')
    : Buffer.from(configuredKey, 'base64').toString('utf8');
  if (!pem.includes('-----BEGIN') || !pem.includes('PRIVATE KEY-----')) {
    throw new HttpError(503, 'MUX_SIGNING_PRIVATE_KEY must be the Mux base64-encoded private key or PEM.');
  }
  const keyObject = createPrivateKey(pem);
  const key = await importJWK(keyObject.export({ format: 'jwk' }), 'RS256');
  const playbackToken = await new SignJWT({ aud: 'v' })
    .setProtectedHeader({ alg: 'RS256', kid: config.muxSigningKeyId, typ: 'JWT' })
    .setSubject(mapping.playbackId)
    .setExpirationTime(`${config.muxSignedTokenTtlSeconds}s`)
    .sign(key);
  return { playbackId: mapping.playbackId, playbackToken };
}
