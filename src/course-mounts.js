import fs from 'node:fs/promises';

export const COURSE_MOUNTS = Object.freeze([
  {
    courseId: '6ae714b41e51f7b004b474e5',
    localPath: './Project-1/courses/Basic of SQL',
    mountPath: '/course-content/6ae714b41e51f7b004b474e5'
  },
  {
    courseId: '6ae714b41e51f7b004b474e9',
    localPath: './Project-1/courses/Basic of Microsoft Excel',
    mountPath: '/course-content/6ae714b41e51f7b004b474e9'
  },
  {
    courseId: '6ae714b41e51f7b004b474e6',
    localPath: './Project-1/courses/Basic of Python',
    mountPath: '/course-content/6ae714b41e51f7b004b474e6'
  },
  {
    courseId: '6ae714b41e51f7b004b474eb',
    localPath: './Project-1/courses/Basic of C Programming',
    mountPath: '/course-content/6ae714b41e51f7b004b474eb'
  },
  {
    courseId: '6ae714b41e51f7b004b474e7',
    localPath: './Project-1/courses/Basic of Microsoft PowerPoint',
    mountPath: '/course-content/6ae714b41e51f7b004b474e7'
  },
  {
    courseId: '6ae714b41e51f7b004b474e8',
    localPath: './Project-1/courses/Basic of Power BI',
    mountPath: '/course-content/6ae714b41e51f7b004b474e8'
  },
  {
    courseId: '6ae714b41e51f7b004b474e4',
    localPath: './Project-1/courses/Basic of Microsoft Word',
    mountPath: '/course-content/6ae714b41e51f7b004b474e4'
  },
  {
    courseId: '6ae714b41e51f7b004b474ea',
    localPath: './Project-1/courses/Basic of Computer',
    mountPath: '/course-content/6ae714b41e51f7b004b474ea'
  }
]);

function decodeMountField(value) {
  return value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
}

export function assertCourseMountInfo(mountInfo, mounts = COURSE_MOUNTS) {
  const entries = mountInfo.split('\n').filter(Boolean).map(line => {
    const [mountFields] = line.split(' - ');
    const fields = mountFields.split(' ');
    return {
      mountPath: decodeMountField(fields[4] || ''),
      options: (fields[5] || '').split(',')
    };
  });
  const expectedPaths = new Set(mounts.map(mount => mount.mountPath));

  for (const mount of mounts) {
    const matches = entries.filter(entry => entry.mountPath === mount.mountPath);
    if (matches.length !== 1 || !matches[0].options.includes('ro')) {
      throw new Error(`Course mount ${mount.mountPath} must exist exactly once and be read-only.`);
    }
  }
  if (entries.some(entry =>
    (entry.mountPath === '/course-content' || entry.mountPath.startsWith('/course-content/')) &&
    !expectedPaths.has(entry.mountPath))) {
    throw new Error('Unexpected parent or unrelated mount exists under /course-content.');
  }
}

export async function assertCourseMountsReadOnly() {
  let mountInfo;
  try {
    mountInfo = await fs.readFile('/proc/self/mountinfo', 'utf8');
  } catch (error) {
    throw new Error('Unable to verify read-only course mounts from the container mount table.', { cause: error });
  }
  assertCourseMountInfo(mountInfo);
}
