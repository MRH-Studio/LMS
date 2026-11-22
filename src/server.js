import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { assertRuntimeConfig, config } from './config.js';
import { assertCourseMountsReadOnly } from './course-mounts.js';
import { connectDatabase } from './db.js';
import { errorHandler, HttpError } from './errors.js';
import authRoutes from './routes/auth.js';
import courseRoutes from './routes/courses.js';
import learningRoutes from './routes/learning.js';
import practiceRoutes from './routes/practice.js';
import analyticsRoutes from './routes/analytics.js';
import uploadsRoutes from './routes/uploads.js';
import { getAiConfigurationStatus } from './services/ai.js';
import { cleanupPreviousDayMuxAssets, getMuxConfigurationStatus } from './services/mux.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = express();

if (config.nodeEnv === 'development') {
  app.use((req, res, next) => {
    const startedAt = process.hrtime.bigint();
    res.once('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      console.log(`${new Date().toISOString()} ${req.method} ${req.path} ${res.statusCode} ${durationMs.toFixed(1)} ms`);
    });
    next();
  });
}

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https://image.mux.com'],
      connectSrc: ["'self'", 'https://stream.mux.com', 'https://image.mux.com'],
      mediaSrc: ["'self'", 'blob:', 'https://stream.mux.com'],
      workerSrc: ["'self'", 'blob:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(express.json({ limit: '128kb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin && origin !== config.appOrigin) return next(new HttpError(403, 'Request origin is not allowed.'));
  next();
});
app.use('/api', (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ error: 'MongoDB is not connected. Configure MONGODB_URI to enable database-backed features.' });
  }
  next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Try again later.' }
});
app.use('/api/auth/login', authLimiter);
const evaluationLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false
});
app.use('/api/practice/submit', evaluationLimiter);
app.use('/api/practice/submissions/:submissionId/evaluate', evaluationLimiter);

app.get('/vendor/lucide.min.js', (req, res, next) => {
  res.sendFile(path.join(projectRoot, 'node_modules', 'lucide', 'dist', 'umd', 'lucide.min.js'), error => {
    if (error) next(error);
  });
});
app.get('/vendor/mux-player.js', (req, res, next) => {
  res.sendFile(path.join(projectRoot, 'node_modules', '@mux', 'mux-player', 'dist', 'mux-player.js'), error => {
    if (error) next(error);
  });
});

app.get('/health', (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.json({
    status: connected ? 'ok' : 'degraded',
    integrations: {
      database: connected ? 'connected' : 'not_configured',
      mux: getMuxConfigurationStatus(),
      ai: getAiConfigurationStatus()
    }
  });
});
app.use('/api/auth', authRoutes);
app.use('/api/courses', courseRoutes);
app.use('/api/learning', learningRoutes);
app.use('/api/practice', practiceRoutes);
app.use('/api/analytics', analyticsRoutes);

const publicRoot = path.join(projectRoot, 'public');
app.use('/client', express.static(path.join(publicRoot, 'client'), {
  index: false,
  dotfiles: 'deny',
  fallthrough: false,
  maxAge: config.nodeEnv === 'production' ? '1h' : 0
}));
app.get('/', (req, res) => res.sendFile(path.join(publicRoot, 'login.html')));
app.get('/portal', (req, res) => res.sendFile(path.join(projectRoot, 'portal.html')));
app.use('/api/uploads', uploadsRoutes);
app.use((req, res, next) => next(new HttpError(404, 'The requested resource was not found.')));
app.use(errorHandler);

async function start() {
  assertRuntimeConfig();
  if (config.nodeEnv === 'production') await assertCourseMountsReadOnly();
  if (config.mongoUri) await connectDatabase(config.mongoUri, config.mongoDbName);
  else console.warn('MONGODB_URI is unset; serving the login UI with database-backed APIs disabled.');
  if (mongoose.connection.readyState === 1 && config.muxTokenId && config.muxTokenSecret) {
    const cleanup = () => cleanupPreviousDayMuxAssets()
      .catch(error => console.error('Unable to clean up previous-day Mux assets:', error));
    void cleanup();
    setInterval(cleanup, 60 * 60 * 1000).unref();
  }
  const server = app.listen(config.port, () => {
    console.log(`MR.H Studio LMS listening at http://localhost:${config.port}`);
    console.log(`Student portal: http://localhost:${config.port}/portal`);
  });
  const shutdown = async () => {
    server.close();
    const mongoose = await import('mongoose');
    await mongoose.default.disconnect();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch(error => {
    console.error('Unable to start LMS:', error.message);
    process.exitCode = 1;
  });
}

export { app, start };
