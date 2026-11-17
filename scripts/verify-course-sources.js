import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COURSE_MOUNTS } from '../src/course-mounts.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function assertNoSymlinkComponents(target) {
  const absolute = path.resolve(target);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const component of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new Error(`Course source contains a symlink component: ${current}`);
  }
}

for (const mount of COURSE_MOUNTS) {
  const source = path.resolve(projectRoot, mount.localPath);
  await assertNoSymlinkComponents(source);
  const stat = await fs.stat(source);
  if (!stat.isDirectory()) throw new Error(`Course source is not a directory: ${source}`);
  console.log(`Verified exact course source directory: ${mount.courseId}`);
}
