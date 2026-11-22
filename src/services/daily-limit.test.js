import assert from 'node:assert/strict';
import test from 'node:test';
import { PlaybackSession } from '../models.js';
import {
  DAILY_LIMIT_MESSAGE,
  DAILY_VIDEO_LIMIT,
  indiaCalendarDate,
  releaseExpiredReservations
} from './daily-limit.js';

test('uses the Asia/Kolkata calendar day rather than UTC midnight', () => {
  assert.equal(indiaCalendarDate(new Date('2026-01-01T18:29:59.000Z')), '2026-01-01');
  assert.equal(indiaCalendarDate(new Date('2026-01-01T18:30:00.000Z')), '2026-01-02');
});

test('enforces a three-video daily limit', () => {
  assert.equal(DAILY_VIDEO_LIMIT, 3);
  assert.equal(DAILY_LIMIT_MESSAGE, "You have completed today's 3 lessons. The next 3 videos will unlock tomorrow.");
});

test('does not release quota for expired completed-lesson rewatch sessions', async t => {
  const originalFind = PlaybackSession.find;
  let filter;
  PlaybackSession.find = query => {
    filter = query;
    return { select: async () => [] };
  };
  t.after(() => { PlaybackSession.find = originalFind; });

  await releaseExpiredReservations('student-id');

  assert.deepEqual(filter.quotaExempt, { $ne: true });
});
