import assert from 'node:assert/strict';
import { scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import test from 'node:test';
import { hashStudentPassword, verifyStudentPassword } from './student-password.js';

const scrypt = promisify(scryptCallback);

test('verifies the registration app scrypt hash and rejects bad credentials', async () => {
  const password = 'student-test-password';
  const salt = '0123456789abcdef0123456789abcdef';
  const hash = (await scrypt(password, salt, 64)).toString('hex');

  assert.equal(await verifyStudentPassword(password, hash, salt), true);
  assert.equal(await verifyStudentPassword('wrong-password', hash, salt), false);
  assert.equal(await verifyStudentPassword(password, 'invalid', salt), false);
});

test('creates credentials in the registration app format', async () => {
  const password = 'another-test-password';
  const credentials = await hashStudentPassword(password);

  assert.match(credentials.passwordSalt, /^[a-f\d]{32}$/);
  assert.match(credentials.passwordHash, /^[a-f\d]{128}$/);
  assert.equal(await verifyStudentPassword(password, credentials.passwordHash, credentials.passwordSalt), true);
});
