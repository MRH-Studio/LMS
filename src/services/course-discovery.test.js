import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertCourseMountInfo, COURSE_MOUNTS } from '../course-mounts.js';
import { discoverCourse, getLessonPractice, resolveCourseDirectory } from './course-discovery.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mrh-lms-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const courseDir = path.join(root, 'course');
  await fs.mkdir(path.join(courseDir, 'Module 1'), { recursive: true });
  const course = { _id: 'test-course', courseName: 'Basic SQL', localPath: './courses/Basic SQL' };
  const mounts = [{ courseId: 'test-course', localPath: course.localPath, mountPath: courseDir }];
  return { course, courseDir, mounts };
}

test('discovers videos as lessons and associates same-basename materials', async t => {
  const { course, courseDir, mounts } = await fixture(t);
  const moduleDir = path.join(courseDir, 'Module 1');
  await fs.writeFile(path.join(moduleDir, '01 - Introduction.mp4'), 'video');
  await fs.writeFile(path.join(moduleDir, '02 - Followup.ogg'), 'video');
  await fs.writeFile(path.join(moduleDir, '01 - Introduction.pdf'), 'pdf');
  await fs.writeFile(path.join(moduleDir, 'starter.sql'), 'select 1;');
  const content = await discoverCourse(course, mounts);

  assert.equal(content.available, true);
  assert.equal(content.modules.length, 1);
  assert.equal(content.modules[0].title, 'Module 1');
  assert.equal(content.lessons.length, 2);
  assert.equal(content.lessons.some(lesson => lesson.filename.endsWith('.ogg')), true);
  assert.equal(content.lessons.find(lesson => lesson.filename.endsWith('.mp4')).title, 'Introduction');
  assert.equal(content.lessons[0].resources.length, 1);
  assert.equal(content.lessons[0].resources[0].type, 'pdf');
  assert.equal(content.resources.some(resource => resource.type === 'code'), true);
  assert.equal(content.lessons.some(lesson => lesson.filename.endsWith('.pdf')), false);
});

test('removes video extensions and trailing UUIDs from fallback lesson titles without reusing IDs', async t => {
  const { course, courseDir, mounts } = await fixture(t);
  const moduleDir = path.join(courseDir, 'Module 1');
  await fs.writeFile(path.join(moduleDir, 'intro-651cb6e9-a9d8-407f-84c4-eb175d36b2d2.mp4'), 'first video');
  await fs.writeFile(path.join(moduleDir, 'intro-651cb6e9-a9d8-407f-84c4-eb175d36b2d2.webm'), 'second video');
  await fs.writeFile(path.join(moduleDir, 'review-abcdef0123456789abcdef0123456789abcdef01.mov'), 'third video');

  const content = await discoverCourse(course, mounts);

  assert.deepEqual(content.lessons.map(lesson => lesson.title), ['Intro', 'Intro', 'Review']);
  assert.notEqual(content.lessons[0].id, content.lessons[1].id);
});

test('reports videos without a module and absent course folders without inventing lessons', async t => {
  const { course, courseDir, mounts } = await fixture(t);
  await fs.writeFile(path.join(courseDir, 'loose-video.mp4'), 'video');
  const content = await discoverCourse(course, mounts);
  assert.equal(content.lessons.length, 0);
  assert.equal(content.reviewFiles[0].reason, 'Video is not inside a module directory.');

  await fs.rm(courseDir, { recursive: true });
  const missing = await discoverCourse(course, mounts);
  assert.equal(missing.available, false);
  assert.deepEqual(missing.modules, []);
});

test('requires a known course ID and its exact relative localPath mapping', async t => {
  const { course, mounts } = await fixture(t);
  assert.equal(resolveCourseDirectory(course, mounts), mounts[0].mountPath);
  for (const localPath of ['../outside', '/etc/passwd', 'C:\\private', './courses/another']) {
    assert.throws(() => resolveCourseDirectory({ ...course, localPath }, mounts), { status: 403 });
  }
  assert.throws(() => resolveCourseDirectory({ ...course, _id: 'unknown' }, mounts), { status: 403 });
});

test('course mounts and Compose entries match the configured LMS course records', async () => {
  const composeUrl = new URL('../../compose.yaml', import.meta.url);
  const compose = await fs.readFile(composeUrl, 'utf8');
  const mountBlocks = compose.split('      - type: bind').slice(1);

  assert.equal(mountBlocks.length, COURSE_MOUNTS.length);
  for (const mount of COURSE_MOUNTS) {
    const block = mountBlocks.find(candidate =>
      candidate.includes(`source: ${mount.localPath}`) &&
      candidate.includes(`target: ${mount.mountPath}`)
    );
    assert.ok(block, `Missing Compose bind mount for ${mount.courseId}`);
    assert.match(block, /read_only: true/);
  }
});

test('rejects symlinked course metadata', async t => {
  const { course, courseDir, mounts } = await fixture(t);
  const moduleDir = path.join(courseDir, 'Module 1');
  await fs.writeFile(path.join(moduleDir, 'lesson.mp4'), 'video');
  const outsideMetadata = path.join(os.tmpdir(), `mrh-lms-${Date.now()}.json`);
  await fs.writeFile(outsideMetadata, JSON.stringify({ title: 'Outside' }));
  t.after(() => fs.rm(outsideMetadata, { force: true }));
  try {
    await fs.symlink(outsideMetadata, path.join(moduleDir, 'lesson.lesson.json'));
  } catch (error) {
    if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) {
      t.skip('Symbolic links are unavailable in this test environment.');
      return;
    }
    throw error;
  }
  await assert.rejects(discoverCourse(course, mounts), { status: 403 });
});

test('requires exact read-only mounts and rejects a mounted course parent', () => {
  const mounts = [{
    courseId: 'test-course',
    localPath: './courses/Basic SQL',
    mountPath: '/course-content/test-course'
  }];
  const mountInfo = [
    '1 0 0:1 / / rw,relatime - overlay overlay rw',
    '2 1 0:2 / /course-content/test-course ro,relatime - ext4 /dev/device ro'
  ].join('\n');
  assert.doesNotThrow(() => assertCourseMountInfo(mountInfo, mounts));
  assert.throws(() => assertCourseMountInfo(mountInfo.replace('ro,relatime', 'rw,relatime'), mounts));
  assert.throws(() => assertCourseMountInfo(
    `${mountInfo}\n3 1 0:3 / /course-content ro,relatime - ext4 /dev/parent ro`,
    mounts
  ));
});

test('loads only explicit practice sidecar requirements', async t => {
  const { course, courseDir, mounts } = await fixture(t);
  const moduleDir = path.join(courseDir, 'Module 1');
  await fs.writeFile(path.join(moduleDir, 'lesson.mp4'), 'video');
  await fs.writeFile(path.join(moduleDir, 'lesson.practice.json'), JSON.stringify({
    questions: [{
      id: 'q1',
      prompt: 'Explain the result.',
      maxScore: 5,
      rubric: [{ criterion: 'Reasoning', points: 5 }]
    }]
  }));
  const content = await discoverCourse(course, mounts);
  const practice = await getLessonPractice(course, content.lessons[0], mounts);
  assert.equal(practice.questions[0].id, 'q1');
  assert.equal(await getLessonPractice(course, {
    ...content.lessons[0],
    filename: 'missing.mp4',
    relativePath: 'Module 1/missing.mp4'
  }, mounts), null);
});
