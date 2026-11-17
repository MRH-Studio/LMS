import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { config } from '../src/config.js';
import { Course } from '../src/models.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const input = JSON.parse(await fs.readFile(path.join(projectRoot, 'mh-study-hub.LMS.json'), 'utf8'));
if (!Array.isArray(input)) throw new Error('Course catalog must be a JSON array.');
if (!config.mongoUri) throw new Error('MONGODB_URI is not configured.');

await mongoose.connect(config.mongoUri);
try {
  let inserted = 0;
  let alreadyPresent = 0;
  for (const item of input) {
    if (!item?._id?.$oid || !item.courseName || !item.localPath) {
      throw new Error('Course catalog entry does not match the supplied _id/courseName/localPath structure.');
    }
    const result = await Course.updateOne(
      { _id: new mongoose.Types.ObjectId(item._id.$oid) },
      {
        $setOnInsert: {
          courseName: item.courseName,
          localPath: item.localPath
        }
      },
      { upsert: true }
    );
    if (result.upsertedCount) inserted += 1;
    else alreadyPresent += 1;
  }
  console.log(`Course import complete: ${inserted} inserted, ${alreadyPresent} existing records preserved.`);
} finally {
  await mongoose.disconnect();
}
