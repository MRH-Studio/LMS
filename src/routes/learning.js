import path from 'node:path';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { asyncRoute, HttpError } from '../errors.js';
import {
  Course,
  LessonProgress,
  PlaybackSession,
  StudentActivity
} from '../models.js';
import { discoverCourse, resolveLessonFile } from '../services/course-discovery.js';
import {
  DAILY_LIMIT_MESSAGE,
  DAILY_VIDEO_LIMIT,
  getDailyRecord,
  finishDailyReservation,
  indiaCalendarDate,
  releaseDailySlot,
  releaseExpiredReservations,
  reserveDailySlot
} from '../services/daily-limit.js';
import { getVideoMimeType, streamVideoFile } from '../services/video-stream.js';

const router = Router();
router.use(authenticate);
const lessonIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const progressSchema = z.object({
  sessionId: z.string().regex(/^[a-f\d]{24}$/i),
  currentTime: z.number().finite().min(0).max(36000),
  duration: z.number().finite().min(1).max(36000),
  playing: z.boolean()
});

async function getEnrolledCourse(student) {
  const course = await Course.findById(student.courseId).select('_id courseName localPath');
  if (!course) throw new HttpError(409, 'Your registered course is no longer available.');
  return course;
}

async function getCourseContent(course) {
  const content = await discoverCourse(course);
  if (!content.available) throw new HttpError(503, 'Course materials are not available yet.');
  return content;
}

router.get('/progress', asyncRoute(async (req, res) => {
  const course = await getEnrolledCourse(req.student);
  const content = await discoverCourse(course);
  const [records, daily] = await Promise.all([
    LessonProgress.find({ studentId: req.student._id, courseId: course._id }).lean(),
    getDailyRecord(req.student._id)
  ]);
  const lessonIds = new Set(content.lessons.map(lesson => lesson.id));
  const relevantRecords = records.filter(record => lessonIds.has(record.lessonId));
  const progress = new Map(relevantRecords.map(record => [record.lessonId, record]));
  res.json({
    courseId: course._id,
    available: content.available,
    totalLessons: content.lessons.length,
    completedLessons: relevantRecords.filter(record => record.completed).length,
    daily: {
      completed: daily.completedCount,
      remaining: Math.max(0, DAILY_VIDEO_LIMIT - daily.completedCount - daily.activeCount),
      limit: DAILY_VIDEO_LIMIT
    },
    lessons: content.lessons.map(lesson => ({
      lessonId: lesson.id,
      completed: progress.get(lesson.id)?.completed || false,
      watchedSeconds: progress.get(lesson.id)?.watchedSeconds || 0,
      lastPositionSeconds: progress.get(lesson.id)?.lastPositionSeconds || 0
    }))
  });
}));

router.get('/next-videos', asyncRoute(async (req, res) => {
  const course = await getEnrolledCourse(req.student);
  const content = await discoverCourse(course);
  const [records, daily] = await Promise.all([
    LessonProgress.find({ studentId: req.student._id, courseId: course._id, completed: true }).select('lessonId').lean(),
    getDailyRecord(req.student._id)
  ]);
  const completed = new Set(records.map(record => record.lessonId));
  const next = content.lessons.filter(lesson => !completed.has(lesson.id)).slice(0, 3);
  const firstEligibleIndex = content.lessons.findIndex(lesson => !completed.has(lesson.id));
  res.json({
    videos: next.map(lesson => ({
      lessonId: lesson.id,
      title: lesson.title,
      moduleTitle: lesson.moduleTitle,
      eligible: content.lessons.indexOf(lesson) === firstEligibleIndex &&
        daily.completedCount + daily.activeCount < DAILY_VIDEO_LIMIT,
      reason: daily.completedCount + daily.activeCount >= DAILY_VIDEO_LIMIT ? 'daily_limit' :
        (content.lessons.indexOf(lesson) === firstEligibleIndex ? null : 'prerequisite')
    })),
    daily: {
      completed: daily.completedCount,
      remaining: Math.max(0, DAILY_VIDEO_LIMIT - daily.completedCount - daily.activeCount),
      limit: DAILY_VIDEO_LIMIT
    }
  });
}));

router.post('/video/start', asyncRoute(async (req, res) => {
  const body = z.object({ lessonId: lessonIdSchema }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, 'A valid lesson ID is required.');
  const course = await getEnrolledCourse(req.student);
  const content = await getCourseContent(course);
  const lessonIndex = content.lessons.findIndex(lesson => lesson.id === body.data.lessonId);
  if (lessonIndex < 0) throw new HttpError(404, 'Lesson was not found in your registered course.');
  const lesson = content.lessons[lessonIndex];
  const localDate = indiaCalendarDate();

  const priorLessonIds = content.lessons.slice(0, lessonIndex).map(item => item.id);
  const completedPrior = await LessonProgress.find({
    studentId: req.student._id,
    courseId: course._id,
    lessonId: { $in: priorLessonIds },
    completed: true
  }).distinct('lessonId');
  if (completedPrior.length !== priorLessonIds.length) throw new HttpError(403, 'Complete the earlier lessons before opening this lesson.');
  const savedProgress = await LessonProgress.findOne({
    studentId: req.student._id,
    courseId: course._id,
    lessonId: lesson.id
  }).lean();
  const quotaExempt = savedProgress?.completed === true;
  const resolved = await resolveLessonFile(course, lesson.id);
  if (!getVideoMimeType(path.extname(resolved.lesson.filename))) {
    throw new HttpError(415, 'This lesson video format is not supported.');
  }
  await releaseExpiredReservations(req.student._id);
  if (!quotaExempt) await reserveDailySlot(req.student._id, localDate);
  let playbackSession;
  try {
    playbackSession = await PlaybackSession.create({
      studentId: req.student._id,
      courseId: course._id,
      lessonId: lesson.id,
      localDate,
      quotaExempt,
      maxPositionSeconds: savedProgress?.lastPositionSeconds || 0,
      watchedSeconds: savedProgress?.watchedSeconds || 0,
      lastReportedAt: new Date()
    });
  } catch (error) {
    if (!quotaExempt) await releaseDailySlot(req.student._id, localDate);
    throw error;
  }
  res.json({
    sessionId: playbackSession._id,
    lesson: { id: lesson.id, title: lesson.title, moduleTitle: lesson.moduleTitle },
    streamUrl: `/api/learning/video/${lesson.id}?sessionId=${playbackSession._id}`,
    dailyLimit: DAILY_VIDEO_LIMIT
  });
}));

router.get('/video/:lessonId', asyncRoute(async (req, res, next) => {
  const parsedLessonId = lessonIdSchema.safeParse(req.params.lessonId);
  const parsedSessionId = lessonIdSchema.safeParse(req.query.sessionId);
  if (!parsedLessonId.success || !parsedSessionId.success) {
    throw new HttpError(400, 'A valid lesson and playback session are required.');
  }
  const course = await getEnrolledCourse(req.student);
  const session = await PlaybackSession.findOne({
    _id: parsedSessionId.data,
    studentId: req.student._id,
    courseId: course._id,
    lessonId: parsedLessonId.data,
    completedAt: null,
    releasedAt: null
  }).lean();
  if (!session) throw new HttpError(404, 'Active playback session was not found.');

  const { lesson, absolute } = await resolveLessonFile(course, parsedLessonId.data);
  return streamVideoFile(req, res, next, absolute, lesson.filename);
}));

router.post('/video/progress', asyncRoute(async (req, res) => {
  const body = progressSchema.safeParse(req.body);
  if (!body.success) throw new HttpError(400, 'Playback progress is invalid.');
  const { sessionId, currentTime, duration, playing } = body.data;
  const session = await PlaybackSession.findOne({
    _id: sessionId,
    studentId: req.student._id,
    courseId: req.student.courseId,
    completedAt: null,
    releasedAt: null
  });
  if (!session) throw new HttpError(404, 'Active playback session was not found.');
  const now = new Date();
  const elapsed = session.lastReportedAt
    ? Math.max(0, Math.min(30, (now.getTime() - session.lastReportedAt.getTime()) / 1000))
    : 0;
  const maxPositionSeconds = Math.max(session.maxPositionSeconds, Math.min(currentTime, duration));
  const observedAdvance = Math.max(0, Math.min(currentTime, duration) - session.maxPositionSeconds);
  const watchedDelta = playing ? Math.min(observedAdvance, elapsed * 2) : 0;
  const updated = await PlaybackSession.findOneAndUpdate(
    { _id: session._id, studentId: req.student._id, completedAt: null, releasedAt: null },
    {
      $max: { maxPositionSeconds },
      $inc: { watchedSeconds: watchedDelta },
      $set: { lastReportedAt: now }
    },
    { new: true }
  );
  if (!updated) throw new HttpError(409, 'Playback session ended before progress could be saved.');
  await LessonProgress.updateOne(
    { studentId: req.student._id, courseId: session.courseId, lessonId: session.lessonId },
    {
      $setOnInsert: { studentId: req.student._id, courseId: session.courseId, lessonId: session.lessonId },
      $max: { lastPositionSeconds: updated.maxPositionSeconds },
      $inc: { watchedSeconds: watchedDelta }
    },
    { upsert: true }
  );
  res.json({ watchedSeconds: updated.watchedSeconds, positionSeconds: updated.maxPositionSeconds });
}));

router.post('/video/stop', asyncRoute(async (req, res) => {
  const body = z.object({ sessionId: z.string().regex(/^[a-f\d]{24}$/i) }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, 'Playback session ID is invalid.');
  const session = await PlaybackSession.findOneAndUpdate(
    {
      _id: body.data.sessionId,
      studentId: req.student._id,
      courseId: req.student.courseId,
      completedAt: null,
      releasedAt: null
    },
    { $set: { releasedAt: new Date() } },
    { new: true }
  );
  if (session && !session.quotaExempt) await releaseDailySlot(req.student._id, session.localDate);
  res.status(204).end();
}));

router.post('/video/complete', asyncRoute(async (req, res) => {
  const body = z.object({
    sessionId: z.string().regex(/^[a-f\d]{24}$/i),
    duration: z.number().finite().min(1).max(36000),
    ended: z.literal(true)
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, 'Video completion details are invalid.');
  const existing = await PlaybackSession.findOne({
    _id: body.data.sessionId,
    studentId: req.student._id,
    courseId: req.student.courseId
  });
  if (!existing) throw new HttpError(404, 'Playback session was not found.');
  if (existing.completedAt) return res.json({ completed: true, alreadyCompleted: true });

  const savedProgress = await LessonProgress.findOne({
    studentId: req.student._id,
    courseId: existing.courseId,
    lessonId: existing.lessonId
  }).lean();
  const maxPositionSeconds = Math.max(existing.maxPositionSeconds, savedProgress?.lastPositionSeconds || 0);
  const watchedSeconds = Math.max(existing.watchedSeconds, savedProgress?.watchedSeconds || 0);
  if (maxPositionSeconds < body.data.duration * 0.9 ||
      watchedSeconds < body.data.duration * 0.7) {
    throw new HttpError(409, 'The lesson has not met the playback completion requirements.');
  }
  const completionDate = indiaCalendarDate();
  await getDailyRecord(req.student._id, completionDate);
  const transaction = await mongoose.startSession();
  let completionAllowed = true;
  try {
    let completedAt;
    await transaction.withTransaction(async () => {
      const session = await PlaybackSession.findOneAndUpdate(
        {
          _id: existing._id,
          studentId: req.student._id,
          completedAt: null,
          releasedAt: null
        },
        { $set: { completedAt: new Date(), releasedAt: new Date() } },
        { new: true, session: transaction }
      );
      if (!session) throw new HttpError(409, 'This playback session is no longer active.');
      completedAt = session.completedAt;
      completionAllowed = session.quotaExempt ||
        await finishDailyReservation(req.student._id, session.localDate, completionDate, transaction);
      if (!completionAllowed) {
        await PlaybackSession.updateOne(
          { _id: session._id },
          { $set: { completedAt: null, releasedAt: new Date() } },
          { session: transaction }
        );
        return;
      }
      await LessonProgress.updateOne(
        { studentId: req.student._id, courseId: session.courseId, lessonId: session.lessonId },
        {
          $set: { completed: true, completedAt },
          $max: { lastPositionSeconds: maxPositionSeconds },
          $inc: { watchedSeconds: 0 }
        },
        { upsert: true, session: transaction }
      );
    });
  } finally {
    await transaction.endSession();
  }
  if (!completionAllowed) {
    throw new HttpError(429, DAILY_LIMIT_MESSAGE);
  }
  const daily = await getDailyRecord(req.student._id);
  res.json({
    completed: true,
    daily: {
      completed: daily.completedCount,
      remaining: Math.max(0, DAILY_VIDEO_LIMIT - daily.completedCount)
    }
  });
}));

router.get('/activity', asyncRoute(async (req, res) => {
  const course = await getEnrolledCourse(req.student);
  const activities = await StudentActivity.find({
    studentId: req.student._id,
    courseId: course._id,
    type: { $in: ['bookmark', 'note', 'favorite'] }
  }).sort({ createdAt: -1 }).lean();
  res.json({ activities });
}));

router.put('/favourite', asyncRoute(async (req, res) => {
  const course = await getEnrolledCourse(req.student);
  const query = { studentId: req.student._id, courseId: course._id, type: 'favorite' };
  const existing = await StudentActivity.findOneAndDelete(query);
  if (existing) return res.json({ favourited: false });
  await StudentActivity.create(query);
  res.json({ favourited: true });
}));

router.put('/bookmarks/:lessonId', asyncRoute(async (req, res) => {
  const parsed = lessonIdSchema.safeParse(req.params.lessonId);
  if (!parsed.success) throw new HttpError(400, 'Lesson ID is invalid.');
  const course = await getEnrolledCourse(req.student);
  const content = await getCourseContent(course);
  const lesson = content.lessons.find(item => item.id === parsed.data);
  if (!lesson) throw new HttpError(404, 'Lesson was not found in your course.');
  const found = await StudentActivity.findOneAndDelete({
    studentId: req.student._id,
    courseId: course._id,
    lessonId: lesson.id,
    type: 'bookmark'
  });
  if (found) return res.json({ bookmarked: false });
  await StudentActivity.create({
    studentId: req.student._id,
    courseId: course._id,
    lessonId: lesson.id,
    type: 'bookmark'
  });
  res.json({ bookmarked: true });
}));

router.post('/notes', asyncRoute(async (req, res) => {
  const body = z.object({
    lessonId: lessonIdSchema,
    text: z.string().trim().min(1).max(5000),
    timestampSeconds: z.number().finite().min(0).max(36000)
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, 'Note details are invalid.');
  const course = await getEnrolledCourse(req.student);
  const content = await getCourseContent(course);
  if (!content.lessons.some(lesson => lesson.id === body.data.lessonId)) throw new HttpError(404, 'Lesson was not found in your course.');
  const activity = await StudentActivity.create({
    studentId: req.student._id,
    courseId: course._id,
    lessonId: body.data.lessonId,
    text: body.data.text,
    timestampSeconds: body.data.timestampSeconds,
    type: 'note'
  });
  res.status(201).json({ activity });
}));

router.delete('/notes/:noteId', asyncRoute(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.noteId)) throw new HttpError(400, 'Note ID is invalid.');
  const result = await StudentActivity.deleteOne({
    _id: req.params.noteId,
    studentId: req.student._id,
    courseId: req.student.courseId,
    type: 'note'
  });
  if (!result.deletedCount) throw new HttpError(404, 'Note was not found.');
  res.status(204).end();
}));

router.post('/rating', asyncRoute(async (req, res) => {
  const body = z.object({ rating: z.number().int().min(1).max(5), text: z.string().trim().max(2000).optional() }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, 'Course rating is invalid.');
  const course = await getEnrolledCourse(req.student);
  await StudentActivity.findOneAndUpdate(
    { studentId: req.student._id, courseId: course._id, type: 'rating' },
    { $set: { rating: body.data.rating, text: body.data.text || '' } },
    { upsert: true, new: true }
  );
  res.status(200).json({ saved: true });
}));

export default router;
