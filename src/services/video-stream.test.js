import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { getVideoMimeType, parseByteRange, streamVideoFile } from './video-stream.js';

test('maps supported video extensions to browser video MIME types', () => {
  assert.equal(getVideoMimeType('.mp4'), 'video/mp4');
  assert.equal(getVideoMimeType('.webm'), 'video/webm');
  assert.equal(getVideoMimeType('.ogg'), 'video/ogg');
  assert.equal(getVideoMimeType('.mov'), 'video/quicktime');
  assert.equal(getVideoMimeType('.txt'), null);
});

test('parses closed, open-ended, and suffix byte ranges', () => {
  assert.deepEqual(parseByteRange('bytes=2-5', 10), { start: 2, end: 5 });
  assert.deepEqual(parseByteRange('bytes=7-', 10), { start: 7, end: 9 });
  assert.deepEqual(parseByteRange('bytes=-3', 10), { start: 7, end: 9 });
  assert.deepEqual(parseByteRange('bytes=8-20', 10), { start: 8, end: 9 });
  assert.equal(parseByteRange(undefined, 10), null);
});

test('rejects malformed, multiple, empty, and unsatisfiable byte ranges', () => {
  for (const range of ['items=0-1', 'bytes=0-1,4-5', 'bytes=-0', 'bytes=10-', 'bytes=4-2']) {
    assert.throws(() => parseByteRange(range, 10), { status: 416 });
  }
  assert.throws(() => parseByteRange('bytes=0-', 0), { status: 416 });
});

test('streams full files and HTTP byte ranges with correct response headers', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lms-video-stream-'));
  const filePath = path.join(directory, 'lesson.mp4');
  await fs.writeFile(filePath, '0123456789');
  const app = express();
  app.get('/video', (req, res, next) => {
    streamVideoFile(req, res, next, filePath, 'lesson.mp4').catch(next);
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error.status || 500).end();
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
    await fs.rm(directory, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/video`;

  const full = await fetch(url);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('content-length'), '10');
  assert.equal(await full.text(), '0123456789');

  const partial = await fetch(url, { headers: { range: 'bytes=2-5' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(partial.headers.get('content-length'), '4');
  assert.equal(await partial.text(), '2345');

  const invalid = await fetch(url, { headers: { range: 'bytes=10-' } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */10');
});
