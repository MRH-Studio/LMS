import 'dotenv/config';
import { randomBytes } from 'node:crypto';

const isProduction = process.env.NODE_ENV === 'production';

export const config = {
  appOrigin: process.env.APP_ORIGIN || 'http://localhost:4000',
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGODB_URI || '',
  mongoDbName: process.env.MONGODB_DB_NAME || '',
  jwtSecret: process.env.JWT_SECRET || '',
  cookieName: process.env.COOKIE_NAME || 'mrh_lms_session',
  muxTokenId: process.env.MUX_TOKEN_ID || '',
  muxTokenSecret: process.env.MUX_TOKEN_SECRET || '',
  muxSigningKeyId: process.env.MUX_SIGNING_KEY_ID || '',
  muxSigningPrivateKey: process.env.MUX_SIGNING_PRIVATE_KEY || '',
  muxSignedTokenTtlSeconds: Number(process.env.MUX_SIGNED_TOKEN_TTL_SECONDS || 3600),
  nvidiaApiKey: process.env.NVIDIA_API_KEY || '',
  nvidiaApiEndpoint: process.env.NVIDIA_API_ENDPOINT || '',
  nvidiaApiAllowedHosts: (process.env.NVIDIA_API_ALLOWED_HOSTS || 'integrate.api.nvidia.com')
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(Boolean),
  nvidiaModel: process.env.NVIDIA_MODEL || '',
  nvidiaRequestTimeoutMs: Number(process.env.NVIDIA_REQUEST_TIMEOUT_MS || 30000),
  cookieSecure: isProduction
};

export function assertRuntimeConfig() {
  if (!config.jwtSecret && config.nodeEnv !== 'production') {
    config.jwtSecret = randomBytes(32).toString('base64url');
    console.warn('JWT_SECRET is unset; using an ephemeral development-only session secret.');
  }
  const missing = [];
  if (config.nodeEnv === 'production' && !config.mongoUri) missing.push('MONGODB_URI');
  if (config.mongoUri && !config.mongoDbName) missing.push('MONGODB_DB_NAME');
  if (config.jwtSecret.length < 32) missing.push('JWT_SECRET (at least 32 characters)');
  if (missing.length) {
    throw new Error(`Missing required environment configuration: ${missing.join(', ')}`);
  }
}
