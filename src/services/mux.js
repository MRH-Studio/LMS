import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createPrivateKey } from 'node:crypto';
import { importJWK, SignJWT } from 'jose';
import { config } from '../config.js';
import { LessonProgress, MuxMapping, PlaybackSession } from '../models.js';
import { HttpError } from '../errors.js';
import { indiaCalendarDate } from './daily-limit.js';
import { discoverCourse, resolveLessonFile } from './course-discovery.js';

const MUX_API = 'https://api.mux.com/video/v1';
const PREPARATION_RETRY_DELAY_MS = 5 * 60 * 1000;
const PREPARATION_POLL_INTERVAL_MS = 2000;
const PREPARATION_POLL_ATTEMPTS = 60;
let uploadQueue = Promise.resolve();

export function getMuxUploadConfigurationStatus() {
  const missing = [];
  if (!config.muxTokenId) missing.push('MUX_TOKEN_ID');
  if (!config.muxTokenSecret) missing.push('MUX_TOKEN_SECRET');
  return { configured: missing.length === 0, missing };
}

export function getMuxConfigurationStatus() {
  const missing = [];
  if (!config.muxSigningKeyId) missing.push('MUX_SIGNING_KEY_ID');
  if (!config.muxSigningPrivateKey) missing.push('MUX_SIGNING_PRIVATE_KEY');
  return {
    configured: missing.length === 0,
    missing,
    upload: getMuxUploadConfigurationStatus()
  };
}

export function isMuxMappingReady(mapping) {
  return Boolean(mapping?.playbackId &&
    !['uploading', 'error', 'deleting', 'deleted'].includes(mapping.status));
}

async function muxRequest(endpoint, options = {}) {
  const credentials = Buffer.from(`${config.muxTokenId}:${config.muxTokenSecret}`).toString('base64');
  const response = await fetch(`${MUX_API}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Basic ${credentials}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  });
  if (!response.ok) {
    const body = await response.text();
    const error = new Error(`Mux API request failed (${response.status}): ${body.slice(0, 500)}`);
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function waitForMuxAsset(uploadId) {
  let assetId;
  for (let attempt = 0; attempt < PREPARATION_POLL_ATTEMPTS; attempt += 1) {
    const { data: upload } = await muxRequest(`/uploads/${encodeURIComponent(uploadId)}`);
    if (upload.status === 'errored' || upload.status === 'cancelled' || upload.status === 'timed_out') {
      throw new Error(`Mux upload entered ${upload.status} state.`);
    }
    if (upload.asset_id) {
      assetId = upload.asset_id;
      break;
    }
    await wait(PREPARATION_POLL_INTERVAL_MS);
  }
  if (!assetId) throw new Error('Mux did not create an asset before the preparation timeout.');

  for (let attempt = 0; attempt < PREPARATION_POLL_ATTEMPTS; attempt += 1) {
    const { data: asset } = await muxRequest(`/assets/${encodeURIComponent(assetId)}`);
    if (asset.status === 'errored') throw new Error('Mux asset preparation failed.');
    const playback = asset.playback_ids?.find(item => item.policy === 'signed');
    if (asset.status === 'ready' && playback) {
      return { assetId, playbackId: playback.id };
    }
    await wait(PREPARATION_POLL_INTERVAL_MS);
  }
  throw new Error('Mux asset did not become ready before the preparation timeout.');
}

async function uploadLessonFile(course, lesson, mappingId) {
  const { absolute } = await resolveLessonFile(course, lesson.id);
  const fileStat = await stat(absolute);
  const { data: upload } = await muxRequest('/uploads', {
    method: 'POST',
    body: JSON.stringify({
      new_asset_settings: { playback_policy: ['signed'] }
    })
  });
  if (!upload.url || !upload.id) throw new Error('Mux did not return a valid direct upload.');

  const response = await fetch(upload.url, {
    method: 'PUT',
    headers: {
      'Content-Length': String(fileStat.size),
      'Content-Type': 'application/octet-stream'
    },
    body: createReadStream(absolute),
    duplex: 'half'
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Mux video upload failed (${response.status}): ${body.slice(0, 500)}`);
  }

  const readyAsset = await waitForMuxAsset(upload.id);
  await MuxMapping.updateOne(
    { _id: mappingId, status: 'uploading' },
    {
      $set: {
        assetId: readyAsset.assetId,
        playbackId: readyAsset.playbackId,
        policy: 'signed',
        status: 'ready'
      }
    }
  );
}

function scheduleLessonUpload(course, lesson, mappingId) {
  uploadQueue = uploadQueue.then(async () => {
    try {
      await uploadLessonFile(course, lesson, mappingId);
    } catch (error) {
      console.error(`Unable to prepare Mux playback for lesson ${lesson.id}:`, error);
      try {
        await MuxMapping.updateOne(
          { _id: mappingId, status: 'uploading' },
          { $set: { status: 'error' } }
        );
      } catch (updateError) {
        console.error(`Unable to record Mux preparation failure for lesson ${lesson.id}:`, updateError);
      }
    }
  });
}

export async function queueMuxAssetPreparation(course, lesson) {
  const existing = await MuxMapping.findOne({ courseId: course._id, lessonId: lesson.id });
  if (isMuxMappingReady(existing) || existing?.status === 'uploading') return existing;
  if (existing?.status === 'error' &&
      Date.now() - new Date(existing.updatedAt).getTime() < PREPARATION_RETRY_DELAY_MS) {
    return existing;
  }

  const uploadConfig = getMuxUploadConfigurationStatus();
  if (!uploadConfig.configured) {
    return { status: 'error', preparationError: `Mux upload is not configured. Missing: ${uploadConfig.missing.join(', ')}.` };
  }

  let claimed;
  try {
    claimed = await MuxMapping.findOneAndUpdate(
      { courseId: course._id, lessonId: lesson.id, status: { $nin: ['ready', 'uploading'] } },
      {
        $set: { status: 'uploading', policy: 'signed' },
        $unset: { assetId: '', playbackId: '' },
        $setOnInsert: { courseId: course._id, lessonId: lesson.id }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    return MuxMapping.findOne({ courseId: course._id, lessonId: lesson.id });
  }
  if (!claimed) return MuxMapping.findOne({ courseId: course._id, lessonId: lesson.id });

  scheduleLessonUpload(course, lesson, claimed._id);
  return claimed;
}

export async function prepareNextMuxLessons(course, lessons) {
  await Promise.all(lessons.slice(0, 3).map(lesson => queueMuxAssetPreparation(course, lesson)));
}

export async function prepareNextMuxLessonsForStudent(course, studentId) {
  const [content, completedIds] = await Promise.all([
    discoverCourse(course),
    LessonProgress.find({ studentId, courseId: course._id, completed: true }).distinct('lessonId')
  ]);
  if (!content.available) return;
  const completed = new Set(completedIds);
  const next = content.lessons.filter(lesson => !completed.has(lesson.id)).slice(0, 3);
  await prepareNextMuxLessons(course, next);
}

function previousIndiaCalendarDate(date = new Date()) {
  const today = indiaCalendarDate(date);
  const midnightUtc = new Date(`${today}T00:00:00.000Z`);
  midnightUtc.setUTCDate(midnightUtc.getUTCDate() - 1);
  return midnightUtc.toISOString().slice(0, 10);
}

export async function cleanupPreviousDayMuxAssets(date = new Date()) {
  const previousDate = previousIndiaCalendarDate(date);
  const sessions = await PlaybackSession.find({
    localDate: previousDate,
    watchedSeconds: { $gt: 0 }
  }).select('courseId lessonId').lean();
  const lessons = new Map();
  for (const session of sessions) {
    lessons.set(`${session.courseId}:${session.lessonId}`, {
      courseId: session.courseId,
      lessonId: session.lessonId
    });
  }

  let deletedCount = 0;
  for (const { courseId, lessonId } of lessons.values()) {
    const mapping = await MuxMapping.findOne({ courseId, lessonId });
    if (!mapping?.assetId || !isMuxMappingReady(mapping)) continue;
    const claimFilter = {
      courseId,
      lessonId,
      assetId: mapping.assetId,
      status: mapping.status || null
    };
    const claimed = await MuxMapping.findOneAndUpdate(
      claimFilter,
      { $set: { status: 'deleting' } },
      { new: true }
    );
    if (!claimed) continue;

    let activeSession;
    try {
      activeSession = await PlaybackSession.exists({
        courseId,
        lessonId,
        completedAt: null,
        releasedAt: null
      });
    } catch (error) {
      await MuxMapping.updateOne(
        { courseId, lessonId, status: 'deleting' },
        { $set: { status: mapping.status || 'ready' } }
      );
      throw error;
    }
    if (activeSession) {
      await MuxMapping.updateOne(
        { courseId, lessonId, status: 'deleting' },
        { $set: { status: mapping.status || 'ready' } }
      );
      continue;
    }

    try {
      await muxRequest(`/assets/${encodeURIComponent(mapping.assetId)}`, { method: 'DELETE' });
    } catch (error) {
      if (error.status !== 404) {
        await MuxMapping.updateOne(
          { courseId, lessonId, status: 'deleting' },
          { $set: { status: mapping.status || 'ready' } }
        );
        throw error;
      }
    }
    await MuxMapping.updateOne(
      { courseId, lessonId, status: 'deleting' },
      {
        $set: { status: 'deleted' },
        $unset: { assetId: '', playbackId: '' }
      }
    );
    deletedCount += 1;
  }
  return deletedCount;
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
