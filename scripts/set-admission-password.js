import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { config } from '../src/config.js';
import { Admission } from '../src/models.js';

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
  throw new Error('Usage: npm run set-admission-password -- <admission-email>');
}
if (!config.mongoUri) throw new Error('MONGODB_URI is not configured.');

await mongoose.connect(config.mongoUri);
try {
  const matches = await Admission.find({ email }).select('_id').limit(2);
  if (matches.length !== 1) {
    throw new Error(matches.length ? 'More than one admission uses this email; update its record ID explicitly.' : 'No admission was found for this email.');
  }
  const password = await readHiddenPassword('New password (minimum 10 characters): ');
  if (password.length < 10 || password.length > 128) {
    throw new Error('Password must be between 10 and 128 characters.');
  }
  const result = await Admission.updateOne(
    { _id: matches[0]._id },
    { $set: { passwordHash: await bcrypt.hash(password, 12) } }
  );
  if (result.matchedCount !== 1) throw new Error('Admission changed before its password could be updated.');
  console.log('Admission password updated.');
} finally {
  await mongoose.disconnect();
}
