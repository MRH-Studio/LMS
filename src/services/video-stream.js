import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from '../errors.js';

const VIDEO_MIME_TYPES = new Map([
  ['.mp4', 'video/mp4'],
  ['.m4v', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.ogg', 'video/ogg'],
  ['.ogv', 'video/ogg'],
  ['.mov', 'video/quicktime'],
  ['.mkv', 'video/x-matroska']
]);

export function getVideoMimeType(extension) {
  return VIDEO_MIME_TYPES.get(extension.toLowerCase()) || null;
}

export function parseByteRange(header, size) {
  if (header == null) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || size <= 0) throw new HttpError(416, 'Requested video range is not satisfiable.');

  const [, startText, endText] = match;
  if (!startText && !endText) throw new HttpError(416, 'Requested video range is not satisfiable.');

  let start;
  let end;
  if (!startText) {
    const suffixLength = Number(endText);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      throw new HttpError(416, 'Requested video range is not satisfiable.');
    }
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(startText);
    end = endText ? Number(endText) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start >= size || end < start) {
      throw new HttpError(416, 'Requested video range is not satisfiable.');
    }
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

export async function streamVideoFile(req, res, next, filePath, filename) {
  const contentType = getVideoMimeType(path.extname(filename));
  if (!contentType) throw new HttpError(415, 'This lesson video format is not supported.');
  const file = await stat(filePath);
  if (!file.isFile()) throw new HttpError(404, 'Lesson video is unavailable.');

  let range;
  try {
    range = parseByteRange(req.get('range'), file.size);
  } catch (error) {
    if (error.status !== 416) throw error;
    res.set('Content-Range', `bytes */${file.size}`);
    return res.status(416).end();
  }

  const start = range?.start ?? 0;
  const end = range?.end ?? file.size - 1;
  res.set({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Length': String(file.size === 0 ? 0 : end - start + 1),
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff'
  });
  if (range) {
    res.status(206);
    res.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
  }
  if (req.method === 'HEAD' || file.size === 0) return res.end();

  const stream = createReadStream(filePath, range ? { start, end } : undefined);
  stream.on('error', error => {
    if (res.headersSent) res.destroy(error);
    else next(error);
  });
  stream.pipe(res);
}
