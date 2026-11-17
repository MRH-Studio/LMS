import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { asyncRoute, HttpError } from '../errors.js';
import { Course, LessonProgress, PracticeSubmission } from '../models.js';
import { discoverCourse, getLessonPractice, resolveLessonFile } from '../services/course-discovery.js';
import { evaluateSubmission } from '../services/ai.js';

const router = Router();
router.use(authenticate);
const objectId = z.string().regex(/^[a-f\d]{24}$/i);

router.get('/submissions', asyncRoute(async (req, res) => {
  const submissions = await PracticeSubmission.find({
    studentId: req.student._id,
    courseId: req.student.courseId
  }).select('-answers').sort({ submittedAt: -1 }).limit(50).lean();
  res.json({ submissions });
}));

async function loadLessonContext(student, lessonId) {
  const course = await Course.findById(student.courseId).select('_id courseName localPath');
  if (!course) throw new HttpError(409, 'Your registered course is no longer available.');
  const content = await discoverCourse(course);
  if (!content.available) throw new HttpError(503, 'Course materials are not available yet.');
  const lesson = content.lessons.find(item => item.id === lessonId);
  if (!lesson) throw new HttpError(404, 'Lesson was not found in your registered course.');
  const completed = await LessonProgress.exists({
    studentId: student._id,
    courseId: course._id,
    lessonId,
    completed: true
  });
  if (!completed) throw new HttpError(403, 'Complete the lesson before opening its practice materials.');
  const resolved = await resolveLessonFile(course, lessonId);
  const practice = await getLessonPractice(course, resolved.lesson);
  const matchingResources = lesson.resources.filter(resource => resource.type === 'pdf');
  return { course, lesson, practice, matchingResources };
}

router.get('/:lessonId', asyncRoute(async (req, res) => {
  const parsed = objectId.safeParse(req.params.lessonId);
  if (!parsed.success) throw new HttpError(400, 'Lesson ID is invalid.');
  const { lesson, practice, matchingResources } = await loadLessonContext(req.student, parsed.data);
  res.json({
    lesson: { id: lesson.id, title: lesson.title },
    available: Boolean(practice),
    unavailableReason: practice ? null : 'Practice questions are not indexed for this lesson yet.',
    questions: practice?.questions.map(({ id, prompt, maxScore }) => ({ id, prompt, maxScore })) || [],
    resources: matchingResources.map(({ id, title, filename, type }) => ({ id, title, filename, type }))
  });
}));

router.post('/submit', asyncRoute(async (req, res) => {
  if (req.body?.aiConsent !== true) {
    throw new HttpError(400, 'Explicit consent is required before sending practice data to the AI provider.');
  }
  const body = z.object({
    lessonId: objectId,
    aiConsent: z.literal(true),
    answers: z.record(z.string(), z.string().max(20000)).refine(value => Object.keys(value).length > 0, 'At least one answer is required.')
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, 'Practice submission is invalid.');
  const { course, lesson, practice } = await loadLessonContext(req.student, body.data.lessonId);
  if (!practice) throw new HttpError(409, 'This lesson does not have indexed practice questions yet.');
  const questionIds = new Set(practice.questions.map(question => question.id));
  if (Object.keys(body.data.answers).some(id => !questionIds.has(id)) ||
      [...questionIds].some(id => !Object.hasOwn(body.data.answers, id))) {
    throw new HttpError(400, 'Submission must include exactly one answer for every practice question.');
  }
  let submission = await PracticeSubmission.create({
    studentId: req.student._id,
    courseId: course._id,
    lessonId: lesson.id,
    answers: body.data.answers,
    evaluationStatus: 'pending'
  });

  try {
    const report = await evaluateSubmission({
      courseName: course.courseName,
      lessonTitle: lesson.title,
      practice,
      answers: body.data.answers
    });
    submission.evaluationStatus = 'complete';
    submission.evaluationReport = report;
    submission.evaluationError = undefined;
    await submission.save();
  } catch (error) {
    submission.evaluationStatus = 'failed';
    submission.evaluationError = error.message;
    await submission.save();
    if (error.status !== 503) throw error;
  }
  res.status(submission.evaluationStatus === 'complete' ? 201 : 202).json({
    submissionId: submission._id,
    status: submission.evaluationStatus,
    report: submission.evaluationReport || null,
    message: submission.evaluationStatus === 'complete'
      ? 'Submission evaluated.'
      : 'Submission saved. AI evaluation is awaiting provider configuration or retry.'
  });
}));

router.post('/submissions/:submissionId/evaluate', asyncRoute(async (req, res) => {
  const consent = z.object({ aiConsent: z.literal(true) }).safeParse(req.body);
  if (!consent.success) {
    throw new HttpError(400, 'Explicit consent is required before sending practice data to the AI provider.');
  }
  const parsed = objectId.safeParse(req.params.submissionId);
  if (!parsed.success) throw new HttpError(400, 'Submission ID is invalid.');
  const submission = await PracticeSubmission.findOne({
    _id: parsed.data,
    studentId: req.student._id,
    courseId: req.student.courseId
  });
  if (!submission) throw new HttpError(404, 'Submission was not found.');
  const course = await Course.findById(submission.courseId).select('_id courseName localPath');
  const content = await discoverCourse(course);
  const lesson = content.lessons.find(item => item.id === submission.lessonId);
  if (!lesson) throw new HttpError(409, 'Lesson materials are no longer available.');
  const resolved = await resolveLessonFile(course, lesson.id);
  const practice = await getLessonPractice(course, resolved.lesson);
  if (!practice) throw new HttpError(409, 'Practice questions are no longer available.');
  const report = await evaluateSubmission({
    courseName: course.courseName,
    lessonTitle: lesson.title,
    practice,
    answers: submission.answers
  });
  submission.evaluationStatus = 'complete';
  submission.evaluationReport = report;
  submission.evaluationError = undefined;
  await submission.save();
  res.json({ submissionId: submission._id, status: submission.evaluationStatus, report });
}));

router.get('/submissions/:submissionId', asyncRoute(async (req, res) => {
  const parsed = objectId.safeParse(req.params.submissionId);
  if (!parsed.success) throw new HttpError(400, 'Submission ID is invalid.');
  const submission = await PracticeSubmission.findOne({
    _id: parsed.data,
    studentId: req.student._id,
    courseId: req.student.courseId
  }).select('-answers');
  if (!submission) throw new HttpError(404, 'Submission was not found.');
  res.json({ submission });
}));

export default router;
