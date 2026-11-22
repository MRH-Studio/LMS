import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { asyncRoute, HttpError } from '../errors.js';
import { Course, LessonProgress, PracticeSubmission, StudentActivity } from '../models.js';
import { discoverCourse, getLessonPractice } from '../services/course-discovery.js';
import { DAILY_VIDEO_LIMIT, getDailyRecord } from '../services/daily-limit.js';

const router = Router();
router.use(authenticate);

router.get('/student', asyncRoute(async (req, res) => {
  const course = await Course.findById(req.student.courseId).select('_id courseName localPath');
  if (!course) throw new HttpError(409, 'Your registered course is no longer available.');
  const content = await discoverCourse(course);
  const [progress, daily, submissions, activities] = await Promise.all([
    LessonProgress.find({ studentId: req.student._id, courseId: course._id }).lean(),
    getDailyRecord(req.student._id),
    PracticeSubmission.find({ studentId: req.student._id, courseId: course._id }).lean(),
    StudentActivity.find({ studentId: req.student._id, courseId: course._id })
      .sort({ createdAt: -1 }).limit(10).lean()
  ]);
  const lessonIds = new Set(content.lessons.map(lesson => lesson.id));
  const relevantProgress = progress.filter(item => lessonIds.has(item.lessonId));
  const completed = relevantProgress.filter(item => item.completed).length;
  const scored = submissions.filter(item => item.evaluationStatus === 'complete' && item.evaluationReport);
  const evaluatedLessonIds = new Set(scored.map(item => item.lessonId));
  const practiceAvailability = await Promise.all(content.lessons
    .filter(lesson => relevantProgress.some(item => item.lessonId === lesson.id && item.completed))
    .map(async lesson => ({ lessonId: lesson.id, practice: await getLessonPractice(course, lesson) })));
  const pendingExercises = practiceAvailability.filter(item => item.practice && !evaluatedLessonIds.has(item.lessonId)).length;
  const averageScore = scored.length
    ? Math.round(scored.reduce((sum, item) => sum + item.evaluationReport.totalScore /
      Math.max(item.evaluationReport.maxScore || 1, 1) * 100, 0) / scored.length)
    : null;
  const progressByModule = content.modules.map(module => {
    const ids = new Set(module.lessons.map(lesson => lesson.id));
    const done = relevantProgress.filter(item => ids.has(item.lessonId) && item.completed).length;
    return { moduleId: module.id, title: module.title, total: module.lessons.length, completed: done };
  });
  res.json({
    course: { id: course._id, courseName: course.courseName, available: content.available },
    totalLessons: content.lessons.length,
    completedLessons: completed,
    progressPercent: content.lessons.length ? Math.round(completed / content.lessons.length * 100) : 0,
    dailyVideosCompleted: daily?.completedCount || 0,
    dailyVideosRemaining: Math.max(0, DAILY_VIDEO_LIMIT - (daily?.completedCount || 0) - (daily?.activeCount || 0)),
    dailyLimit: DAILY_VIDEO_LIMIT,
    learningTimeSeconds: progress.reduce((sum, item) => sum + (item.watchedSeconds || 0), 0),
    practiceSubmissions: submissions.length,
    averageEvaluationScore: averageScore,
    pendingExercises,
    moduleProgress: progressByModule,
    recentActivity: [
      ...activities.map(item => ({
      type: item.type,
      lessonId: item.lessonId || null,
      createdAt: item.createdAt,
      text: item.type === 'note' ? item.text : null,
      rating: item.rating || null
      })),
      ...relevantProgress.filter(item => item.completed).map(item => ({
        type: 'lesson_completed',
        lessonId: item.lessonId,
        createdAt: item.completedAt || item.updatedAt
      })),
      ...submissions.map(item => ({
        type: 'practice_submission',
        lessonId: item.lessonId,
        createdAt: item.submittedAt,
        evaluationStatus: item.evaluationStatus
      }))
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 10)
  });
}));

export default router;
