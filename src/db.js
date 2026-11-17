import mongoose from 'mongoose';

export async function connectDatabase(uri) {
  await mongoose.connect(uri, { autoIndex: true, serverSelectionTimeoutMS: 10000 });
  return mongoose.connection;
}
