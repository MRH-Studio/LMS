import assert from 'node:assert/strict';
import test from 'node:test';
import { DAILY_VIDEO_LIMIT, indiaCalendarDate } from './daily-limit.js';

test('uses the Asia/Kolkata calendar day rather than UTC midnight', () => {
  assert.equal(indiaCalendarDate(new Date('2026-01-01T18:29:59.000Z')), '2026-01-01');
  assert.equal(indiaCalendarDate(new Date('2026-01-01T18:30:00.000Z')), '2026-01-02');
});

test('enforces a four-video daily limit', () => {
  assert.equal(DAILY_VIDEO_LIMIT, 4);
});
