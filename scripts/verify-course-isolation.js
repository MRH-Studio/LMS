import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertCourseMountsReadOnly, COURSE_MOUNTS } from '../src/course-mounts.js';

async function findReadableFile(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const candidate = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Course content contains a symlink: ${candidate}`);
    if (entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) {
      const nested = await findReadableFile(candidate);
      if (nested) return nested;
    } else if (entry.isFile()) {
      const handle = await fs.open(candidate, 'r');
      try {
        await handle.read(Buffer.alloc(1), 0, 1, 0);
      } finally {
        await handle.close();
      }
      return candidate;
    }
  }
  return null;
}

await assertCourseMountsReadOnly();
const expectedNames = new Set(COURSE_MOUNTS.map(mount => path.basename(mount.mountPath)));
const contentEntries = await fs.readdir('/course-content', { withFileTypes: true });
if (contentEntries.some(entry => !entry.isDirectory() || !expectedNames.has(entry.name)) ||
    contentEntries.length !== expectedNames.size) {
  throw new Error('The course mount parent contains an unexpected entry or is not isolated.');
}

for (const mount of COURSE_MOUNTS) {
  const stat = await fs.lstat(mount.mountPath);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`Authorized course mount is not a real directory: ${mount.mountPath}`);
  }
  const sample = await findReadableFile(mount.mountPath);
  if (!sample) throw new Error(`No readable course file exists in ${mount.mountPath}.`);

  const probe = path.join(mount.mountPath, `.lms-write-check-${crypto.randomUUID()}`);
  let writeError;
  try {
    await fs.writeFile(probe, 'read-only verification');
  } catch (error) {
    writeError = error;
  }
  if (!writeError) {
    await fs.rm(probe);
    throw new Error(`Course mount is writable: ${mount.mountPath}`);
  }
  if (!['EROFS', 'EACCES'].includes(writeError.code)) throw writeError;
  console.log(`Verified readable, read-only course mount: ${mount.courseId}`);
}
