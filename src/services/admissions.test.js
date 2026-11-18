import assert from 'node:assert/strict';
import test from 'node:test';
import { courseSlug } from './admissions.js';

test('matches admissions course slugs to LMS course names', () => {
  assert.equal(courseSlug('basic-of-python'), courseSlug('Basic of Python'));
});
