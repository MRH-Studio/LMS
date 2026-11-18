import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;

export async function verifyStudentPassword(password, passwordHash, passwordSalt) {
  if (typeof passwordHash !== 'string' || !/^[a-f\d]{128}$/i.test(passwordHash) ||
      typeof passwordSalt !== 'string' || !/^[a-f\d]{32}$/i.test(passwordSalt)) {
    return false;
  }
  const expected = Buffer.from(passwordHash, 'hex');
  const actual = await scrypt(password, passwordSalt, KEY_LENGTH);
  return timingSafeEqual(actual, expected);
}

export async function hashStudentPassword(password) {
  const passwordSalt = randomBytes(16).toString('hex');
  const passwordHash = (await scrypt(password, passwordSalt, KEY_LENGTH)).toString('hex');
  return { passwordHash, passwordSalt };
}
