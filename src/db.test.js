import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import test from 'node:test';
import { connectDatabase } from './db.js';

test('connects to the explicitly configured Mongo database', async () => {
  const originalConnect = mongoose.connect;
  let connectionOptions;
  mongoose.connect = async (_uri, options) => {
    connectionOptions = options;
    return mongoose;
  };
  try {
    await assert.rejects(connectDatabase('mongodb://localhost/test', ''), /MONGODB_DB_NAME is required/);
    await connectDatabase('mongodb://localhost/test', 'mh-study-hub');
    assert.equal(connectionOptions.dbName, 'mh-study-hub');
  } finally {
    mongoose.connect = originalConnect;
  }
});
