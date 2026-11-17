import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { authenticate } from '../middleware/auth.js';
import { asyncRoute, HttpError } from '../errors.js';
import { Course, LessonProgress } from '../models.js';
import { discoverCourse, resolveDiscoveredResource } from '../services/course-discovery.js';

const router = Router();

router.get('/', asyncRoute(async (req, res) => {
  const courses = await Course.find({}).select('courseName').sort({ courseName: 1 }).lean();
  res.json({ courses: courses.map(course => ({ id: course._id, courseName: course.courseName })) });
}));

router.use(authenticate);

router.get('/my-course', asyncRoute(async (req, res) => {
  const course = await Course.findById(req.student.courseId).select('_id courseName localPath');
  if (!course) throw new HttpError(409, 'Your registered course is no longer available.');
  res.json({ course: { id: course._id, courseName: course.courseName } });
}));

router.get('/my-course/content', asyncRoute(async (req, res) => {
  const course = await Course.findById(req.student.courseId).select('_id courseName localPath');
  if (!course) throw new HttpError(409, 'Your registered course is no longer available.');
  const content = await discoverCourse(course);
  if (!content.available) {
    return res.json({
      course: { id: course._id, courseName: course.courseName },
      available: false,
      modules: [],
      lessons: [],
      resources: [],
      reviewFiles: []
    });
  }
  const progress = await LessonProgress.find({ studentId: req.student._id, courseId: course._id }).lean();
  const byLesson = new Map(progress.map(item => [item.lessonId, item]));
  const lessons = content.lessons.map(({ relativePath, resources, ...lesson }) => ({
    ...lesson,
    resources: resources.map(({ relativePath: resourcePath, ...resource }) => resource),
    progress: byLesson.get(lesson.id) || { completed: false, lastPositionSeconds: 0, watchedSeconds: 0 }
  }));
  const lessonIds = new Map(lessons.map(lesson => [lesson.id, lesson]));
  const modules = content.modules.map(module => ({
    id: module.id,
    title: module.title,
    lessons: module.lessons.map(lesson => lessonIds.get(lesson.id)),
    resources: module.resources.map(({ relativePath, ...resource }) => resource)
  }));
  res.json({
    course: { id: course._id, courseName: course.courseName },
    available: true,
    modules,
    lessons,
    resources: content.resources.map(({ relativePath, ...resource }) => resource),
    reviewFiles: content.reviewFiles
  });
}));

router.get('/my-course/resources/:resourceId', asyncRoute(async (req, res) => {
  const course = await Course.findById(req.student.courseId).select('_id courseName localPath');
  if (!course) throw new HttpError(409, 'Your registered course is no longer available.');
  const { resource, absolute } = await resolveDiscoveredResource(course, req.params.resourceId);
  if (resource.type === 'pdf') {
    const content = await discoverCourse(course);
    const ownerLesson = content.lessons.find(lesson =>
      lesson.resources.some(item => item.id === resource.id)
    );
    if (ownerLesson && !(await LessonProgress.exists({
      studentId: req.student._id,
      courseId: course._id,
      lessonId: ownerLesson.id,
      completed: true
    }))) {
      throw new HttpError(403, 'Complete the lesson before opening its practice PDF.');
    }
  }
  const fileStat = await fs.promises.stat(absolute);
  res.type(path.extname(absolute));
  res.setHeader('Content-Length', fileStat.size);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(resource.filename)}`);
  const stream = fs.createReadStream(absolute);
  stream.on('error', error => res.destroy(error));
  stream.pipe(res);
}));

export default router;
