import mongoose from 'mongoose';

export async function connectDatabase(uri, databaseName) {
  if (!databaseName) throw new Error('MONGODB_DB_NAME is required when connecting to MongoDB.');
  await mongoose.connect(uri, { dbName: databaseName, autoIndex: true, serverSelectionTimeoutMS: 10000 });
  return mongoose.connection;
}
