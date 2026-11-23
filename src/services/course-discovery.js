import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../errors.js';
import { COURSE_MOUNTS } from '../course-mounts.js';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.ogg']);
const RESOURCE_TYPES = new Map([
  ['.pdf', 'pdf'],
  ['.md', 'document'],
  ['.txt', 'document'],
  ['.doc', 'document'],
  ['.docx', 'document'],
  ['.ppt', 'presentation'],
  ['.pptx', 'presentation'],
  ['.xls', 'spreadsheet'],
  ['.xlsx', 'spreadsheet'],
  ['.csv', 'spreadsheet'],
  ['.py', 'code'],
  ['.c', 'code'],
  ['.h', 'code'],
  ['.cpp', 'code'],
  ['.java', 'code'],
  ['.js', 'code'],
  ['.ts', 'code'],
  ['.sql', 'code'],
  ['.json', 'data'],
  ['.png', 'image'],
  ['.jpg', 'image'],
  ['.jpeg', 'image'],
  ['.gif', 'image'],
  ['.svg', 'image'],
  ['.zip', 'archive']
]);

function stableId(relativePath) {
  return crypto.createHash('sha256').update(relativePath.replaceAll('\\', '/')).digest('hex').slice(0, 24);
}

function cleanTitle(filename) {
  const basename = path.basename(filename, path.extname(filename))
    .replace(/(?:[-_ ]+[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}|[-_ ]+[a-f\d]{16,64})$/i, '')
    .replace(/^\s*(?:module|lesson|video)?\s*\d+(?:[._ -]+\d+)?\s*[-_.):]*\s*/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const title = basename || path.basename(filename, path.extname(filename));
  return title.charAt(0).toLocaleUpperCase() + title.slice(1);
}

function comparisonKey(value) {
  return value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

async function listTree(directory, root = directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new HttpError(403, 'Symbolic links are not allowed in course content.');
    if (entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) result.push(...await listTree(absolute, root));
    else if (entry.isFile()) result.push({
      absolute,
      relativePath: path.relative(root, absolute),
      filename: entry.name,
      extension: path.extname(entry.name).toLowerCase()
    });
  }
  return result;
}

async function assertNoSymlinkComponents(target) {
  const absolute = path.resolve(target);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const component of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new HttpError(403, 'Symbolic links are not allowed in course content.');
  }
}

function assertCourseMapping(course, mounts = COURSE_MOUNTS) {
  const courseId = course?._id == null ? '' : String(course._id);
  const mapping = mounts.find(item => item.courseId === courseId);
  if (!mapping) throw new HttpError(403, 'This course has no authorized filesystem mount.');
  if (typeof course.localPath !== 'string' || !course.localPath.trim()) {
    throw new HttpError(422, 'Course content path is missing.');
  }
  if (path.isAbsolute(course.localPath) || path.win32.isAbsolute(course.localPath) ||
      course.localPath.split(/[\\/]/).includes('..') ||
      course.localPath !== mapping.localPath) {
    throw new HttpError(403, 'Course ID and content path do not match an authorized mount.');
  }
  return mapping.mountPath;
}

export function resolveCourseDirectory(course, mounts = COURSE_MOUNTS) {
  return assertCourseMapping(course, mounts);
}

async function assertRealPathInsideRoot(root, filePath) {
  const absoluteRoot = path.resolve(root);
  const absolutePath = path.resolve(filePath);
  const requestedRelative = path.relative(absoluteRoot, absolutePath);
  if (!requestedRelative || requestedRelative.startsWith(`..${path.sep}`) ||
      requestedRelative === '..' || path.isAbsolute(requestedRelative)) {
    throw new HttpError(403, 'Resource path is outside the selected course directory.');
  }
  await assertNoSymlinkComponents(absoluteRoot);
  await assertNoSymlinkComponents(absolutePath);
  const [realRoot, realPath] = await Promise.all([fs.realpath(root), fs.realpath(filePath)]);
  const relative = path.relative(realRoot, realPath);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new HttpError(403, 'Resource path is outside the selected course directory.');
  }
  return realPath;
}

export async function discoverCourse(course, mounts = COURSE_MOUNTS) {
  const directory = resolveCourseDirectory(course, mounts);
  let stat;
  try {
    await assertNoSymlinkComponents(directory);
    stat = await fs.stat(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return { available: false, modules: [], lessons: [], resources: [], reviewFiles: [] };
    throw error;
  }
  if (!stat.isDirectory()) throw new HttpError(422, 'Configured course content path is not a directory.');

  const files = await listTree(directory);
  const topEntries = await fs.readdir(directory, { withFileTypes: true });
  const videoDirectories = new Set(files
    .filter(file => VIDEO_EXTENSIONS.has(file.extension))
    .map(file => file.relativePath.split(path.sep)[0]));
  const moduleDirectories = topEntries
    .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith('.') && videoDirectories.has(entry.name))
    .map(entry => entry.name);
  const modules = new Map(moduleDirectories.map((name, index) => [name, {
    id: stableId(`module/${name}`),
    title: name,
    order: index,
    lessons: [],
    resources: []
  }]));
  const lessons = [];
  const resources = [];
  const reviewFiles = [];
  const moduleLessons = new Map();

  for (const file of files) {
    if (!VIDEO_EXTENSIONS.has(file.extension)) continue;
    const topDirectory = file.relativePath.split(path.sep)[0];
    const module = modules.get(topDirectory);
    if (module) {
      const lesson = {
        id: stableId(file.relativePath),
        title: cleanTitle(file.filename),
        filename: file.filename,
        relativePath: file.relativePath,
        moduleId: module.id,
        moduleTitle: module.title,
        order: lessons.length,
        durationSeconds: null,
        resources: []
      };
      lessons.push(lesson);
      module.lessons.push(lesson);
      if (!moduleLessons.has(module.id)) moduleLessons.set(module.id, []);
      moduleLessons.get(module.id).push({
        lesson,
        key: comparisonKey(path.basename(file.filename, file.extension))
      });
    } else {
      reviewFiles.push({ name: file.filename, reason: 'Video is not inside a module directory.' });
    }
  }

  for (const file of files) {
    if (VIDEO_EXTENSIONS.has(file.extension) || file.filename.endsWith('.practice.json') ||
        file.filename.endsWith('.lesson.json')) continue;
    const topDirectory = file.relativePath.split(path.sep)[0];
    const module = modules.get(topDirectory);
    const fileId = stableId(file.relativePath);
    const type = RESOURCE_TYPES.get(file.extension);
    if (!type) {
      reviewFiles.push({ name: file.filename, reason: 'Unsupported or unclassified file type.' });
      continue;
    }
    const resource = {
      id: fileId,
      title: cleanTitle(file.filename),
      filename: file.filename,
      type,
      moduleId: module?.id || null,
      moduleTitle: module?.title || null,
      relativePath: file.relativePath
    };
    const filenameKey = comparisonKey(path.basename(file.filename, file.extension));
    const candidates = module ? (moduleLessons.get(module.id) || [])
      .filter(candidate => filenameKey === candidate.key ||
        filenameKey.startsWith(candidate.key) || candidate.key.startsWith(filenameKey))
      .sort((a, b) => b.key.length - a.key.length) : [];
    const best = candidates[0];
    const lesson = best && (!candidates[1] || best.key.length > candidates[1].key.length)
      ? best.lesson
      : null;
    if (lesson) lesson.resources.push(resource);
    else if (module) module.resources.push(resource);
    else resources.push(resource);
  }

  for (const module of modules.values()) {
    module.lessons.sort((a, b) => a.filename.localeCompare(b.filename, undefined, { numeric: true, sensitivity: 'base' }));
    module.resources.sort((a, b) => a.title.localeCompare(b.title));
  }
  for (const lesson of lessons) {
    const metadataPath = path.join(
      directory,
      path.dirname(lesson.relativePath),
      `${path.basename(lesson.filename, path.extname(lesson.filename))}.lesson.json`
    );
    try {
      const safePath = await assertRealPathInsideRoot(directory, metadataPath);
      const metadata = JSON.parse(await fs.readFile(safePath, 'utf8'));
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        throw new HttpError(422, 'Lesson metadata must be a JSON object.');
      }
      if (metadata.title !== undefined && (typeof metadata.title !== 'string' || !metadata.title.trim())) {
        throw new HttpError(422, 'Lesson metadata title must be a non-empty string.');
      }
      if (metadata.description !== undefined && typeof metadata.description !== 'string') {
        throw new HttpError(422, 'Lesson metadata description must be a string.');
      }
      if (metadata.durationSeconds !== undefined &&
          (!Number.isFinite(metadata.durationSeconds) || metadata.durationSeconds <= 0)) {
        throw new HttpError(422, 'Lesson metadata durationSeconds must be positive.');
      }
      if (metadata.title) lesson.title = metadata.title.trim();
      if (metadata.description !== undefined) lesson.description = metadata.description;
      if (metadata.durationSeconds !== undefined) lesson.durationSeconds = metadata.durationSeconds;
    } catch (error) {
      if (error.code !== 'ENOENT') {
        if (error instanceof SyntaxError) throw new HttpError(422, 'Lesson metadata is not valid JSON.');
        throw error;
      }
    }
  }
  const orderedModules = [...modules.values()].filter(module => module.lessons.length || module.resources.length)
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
  const orderedLessons = orderedModules.flatMap(module => module.lessons);
  orderedModules.forEach((module, index) => { module.order = index; });
  orderedLessons.forEach((lesson, index) => { lesson.order = index; });
  const associatedResources = orderedModules.flatMap(module => [
    ...module.resources,
    ...module.lessons.flatMap(lesson => lesson.resources)
  ]);
  return {
    available: true,
    modules: orderedModules,
    lessons: orderedLessons,
    resources: [...associatedResources, ...resources],
    reviewFiles
  };
}

export async function resolveDiscoveredResource(course, resourceId, mounts = COURSE_MOUNTS) {
  const directory = resolveCourseDirectory(course, mounts);
  const content = await discoverCourse(course, mounts);
  const resource = content.resources.find(item => item.id === resourceId);
  if (!resource) throw new HttpError(404, 'Resource was not found for this course.');
  const absolute = path.resolve(directory, resource.relativePath);
  const resolvedRoot = path.resolve(directory);
  const relative = path.relative(resolvedRoot, absolute);
  if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new HttpError(403, 'Resource path is outside the course directory.');
  }
  return { resource, absolute: await assertRealPathInsideRoot(directory, absolute) };
}

export async function getLessonPractice(course, lesson, mounts = COURSE_MOUNTS) {
  const directory = resolveCourseDirectory(course, mounts);
  if (!lesson.relativePath) throw new HttpError(422, 'Lesson file mapping is incomplete.');
  const moduleDirectory = path.join(directory, path.dirname(lesson.relativePath));
  const relative = path.relative(directory, moduleDirectory);
  if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new HttpError(403, 'Practice metadata path is outside the course directory.');
  }
  const lessonRelative = lesson.filename;
  const practicePath = path.join(moduleDirectory, `${path.basename(lessonRelative, path.extname(lessonRelative))}.practice.json`);
  try {
    const safePath = await assertRealPathInsideRoot(directory, practicePath);
    const raw = await fs.readFile(safePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        !Array.isArray(parsed.questions) || parsed.questions.length === 0) {
      throw new HttpError(422, 'Practice metadata must contain at least one question.');
    }
    const ids = new Set();
    for (const question of parsed.questions) {
      const rubric = question?.rubric;
      const hasRubric = Array.isArray(rubric)
        ? rubric.length > 0
        : Boolean(rubric && typeof rubric === 'object' && Object.keys(rubric).length);
      if (!question || typeof question.id !== 'string' || !question.id.trim() ||
          typeof question.prompt !== 'string' || !question.prompt.trim() ||
          !Number.isFinite(question.maxScore) || question.maxScore <= 0 || !hasRubric) {
        throw new HttpError(422, 'Each practice question needs an id, prompt, positive maxScore, and rubric.');
      }
      if (ids.has(question.id)) throw new HttpError(422, 'Practice question IDs must be unique within a lesson.');
      ids.add(question.id);
    }
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new HttpError(422, 'Practice metadata is not valid JSON.');
    throw error;
  }
}

export async function resolveLessonFile(course, lessonId, mounts = COURSE_MOUNTS) {
  const directory = resolveCourseDirectory(course, mounts);
  const content = await discoverCourse(course, mounts);
  const lesson = content.lessons.find(item => item.id === lessonId);
  if (!lesson) throw new HttpError(404, 'Lesson was not found for this course.');
  const found = (await listTree(directory)).find(file => stableId(file.relativePath) === lessonId);
  if (!found) throw new HttpError(404, 'Lesson file is unavailable.');
  return { lesson: { ...lesson, relativePath: found.relativePath }, absolute: await assertRealPathInsideRoot(directory, found.absolute) };
}
