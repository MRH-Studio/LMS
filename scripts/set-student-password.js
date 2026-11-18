import mongoose from 'mongoose';
import { config } from '../src/config.js';
import { Student } from '../src/models.js';
import { hashStudentPassword } from '../src/services/student-password.js';

function readHiddenPassword(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Run this command in an interactive terminal so the password can be entered privately.');
  }
  return new Promise((resolve, reject) => {
    let value = '';
    const input = process.stdin;
    const finish = (error, password) => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(password);
    };
    const onData = chunk => {
      const text = chunk.toString('utf8');
      if (text === '\u0003') return finish(new Error('Password update cancelled.'));
      if (text === '\r' || text === '\n') return finish(null, value);
      if (text === '\u007f' || text === '\b') {
        value = value.slice(0, -1);
        return;
      }
      if (!/[\u0000-\u001f]/.test(text)) value += text;
    };
    process.stdout.write(prompt);
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error('Usage: npm run set-student-password -- <student-email>');
}
if (!config.mongoUri) throw new Error('MONGODB_URI is not configured.');

await mongoose.connect(config.mongoUri);
try {
  const matches = await Student.find({ email }).select('_id').limit(2);
  if (matches.length !== 1) {
    throw new Error(matches.length ? 'More than one student uses this email; update its record ID explicitly.' : 'No student was found for this email.');
  }
  const password = await readHiddenPassword('New password (minimum 10 characters): ');
  if (password.length < 10 || password.length > 128) {
    throw new Error('Password must be between 10 and 128 characters.');
  }
  const result = await Student.updateOne(
    { _id: matches[0]._id },
    { $set: { ...await hashStudentPassword(password), passwordUpdatedAt: new Date() } }
  );
  if (result.matchedCount !== 1) throw new Error('Student changed before its password could be updated.');
  console.log('Student password updated.');
} finally {
  await mongoose.disconnect();
}
