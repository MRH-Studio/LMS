import { Router } from 'express';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asyncRoute, HttpError } from '../errors.js';
import { authenticate } from '../middleware/auth.js';
import { isAdmissionPaymentProof } from '../services/admission-files.js';

const router = Router();
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const uploadsRoot = path.resolve(process.env.UPLOADS_DIRECTORY || path.join(projectRoot, 'uploads'));
const imageTypes = new Map([
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp']
]);

router.get('/*', authenticate, asyncRoute(async (req, res) => {
  const relativePath = String(req.params[0] || '');
  const pathParts = relativePath.split('/');
  if (!relativePath || relativePath.includes('\\') || path.posix.normalize(relativePath) !== relativePath ||
      pathParts.some(part => !part || part === '.' || part === '..')) {
    throw new HttpError(404, 'Payment proof was not found.');
  }
  if (!isAdmissionPaymentProof(req.admission, relativePath)) {
    throw new HttpError(404, 'Payment proof was not found.');
  }
  const contentType = imageTypes.get(path.posix.extname(relativePath).toLowerCase());
  if (!contentType) throw new HttpError(404, 'Payment proof was not found.');

  const absolutePath = path.resolve(uploadsRoot, ...pathParts);
  const withinRoot = path.relative(uploadsRoot, absolutePath);
  if (!withinRoot || withinRoot.startsWith(`..${path.sep}`) || path.isAbsolute(withinRoot)) {
    throw new HttpError(404, 'Payment proof was not found.');
  }
  let realPath;
  try {
    const [realRoot, realFile] = await Promise.all([
      fs.realpath(uploadsRoot),
      fs.realpath(absolutePath)
    ]);
    const realRelative = path.relative(realRoot, realFile);
    if (!realRelative || realRelative.startsWith(`..${path.sep}`) ||
        realRelative === '..' || path.isAbsolute(realRelative)) {
      throw new HttpError(404, 'Payment proof was not found.');
    }
    realPath = realFile;
  } catch (error) {
    if (error.code === 'ENOENT') throw new HttpError(404, 'Payment proof was not found.');
    throw error;
  }

  res.set({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': contentType
  });
  const stream = createReadStream(realPath);
  stream.on('error', error => res.destroy(error));
  stream.pipe(res);
}));

export default router;
