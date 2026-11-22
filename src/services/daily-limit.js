import { DailyLearning, PlaybackSession } from '../models.js';
import { HttpError } from '../errors.js';

export const DAILY_VIDEO_LIMIT = 3;
export const DAILY_LIMIT_MESSAGE = "You have completed today's 3 lessons. The next 3 videos will unlock tomorrow.";

export function indiaCalendarDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function ensureDailyRecord(studentId, localDate) {
  try {
    return await DailyLearning.findOneAndUpdate(
      { studentId, localDate },
      { $setOnInsert: { studentId, localDate, completedCount: 0, activeCount: 0 } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code === 11000) return DailyLearning.findOne({ studentId, localDate });
    throw error;
  }
}

export async function getDailyRecord(studentId, localDate = indiaCalendarDate()) {
  await releaseExpiredReservations(studentId);
  return (await ensureDailyRecord(studentId, localDate)).toObject();
}

export async function releaseExpiredReservations(studentId) {
  const expiredBefore = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const expired = await PlaybackSession.find({
    studentId,
    quotaExempt: { $ne: true },
    completedAt: null,
    releasedAt: null,
    lastReportedAt: { $lt: expiredBefore }
  }).select('_id localDate');
  for (const item of expired) {
    const released = await PlaybackSession.findOneAndUpdate(
      { _id: item._id, releasedAt: null, completedAt: null },
      { $set: { releasedAt: new Date() } },
      { new: true }
    );
    if (released) {
      await DailyLearning.updateOne(
        { studentId, localDate: released.localDate, activeCount: { $gt: 0 } },
        { $inc: { activeCount: -1 } }
      );
    }
  }
}

export async function finishDailyReservation(studentId, reservationDate, completionDate, session) {
  if (reservationDate === completionDate) {
    const result = await DailyLearning.updateOne(
      { studentId, localDate: completionDate, activeCount: { $gt: 0 }, completedCount: { $lt: DAILY_VIDEO_LIMIT } },
      { $inc: { activeCount: -1, completedCount: 1 } },
      { session }
    );
    if (result.modifiedCount !== 1) throw new HttpError(409, 'The daily viewing reservation could not be completed.');
    return true;
  }

  const released = await DailyLearning.updateOne(
    { studentId, localDate: reservationDate, activeCount: { $gt: 0 } },
    { $inc: { activeCount: -1 } },
    { session }
  );
  if (released.modifiedCount !== 1) throw new HttpError(409, 'The daily viewing reservation could not be released.');

  const completion = await DailyLearning.updateOne(
    {
      studentId,
      localDate: completionDate,
      $expr: {
        $lt: [
          { $add: [{ $ifNull: ['$completedCount', 0] }, { $ifNull: ['$activeCount', 0] }] },
          DAILY_VIDEO_LIMIT
        ]
      }
    },
    { $inc: { completedCount: 1 } },
    { session }
  );
  if (completion.modifiedCount !== 1) {
    return false;
  }
  return true;
}

export async function reserveDailySlot(studentId, localDate = indiaCalendarDate()) {
  await ensureDailyRecord(studentId, localDate);
  const record = await DailyLearning.findOneAndUpdate(
    {
      studentId,
      localDate,
      $expr: {
        $lt: [
          { $add: [{ $ifNull: ['$completedCount', 0] }, { $ifNull: ['$activeCount', 0] }] },
          DAILY_VIDEO_LIMIT
        ]
      }
    },
    { $inc: { activeCount: 1 } },
    { new: true }
  );
  if (!record) throw new HttpError(429, DAILY_LIMIT_MESSAGE);
  return record;
}

export async function releaseDailySlot(studentId, localDate) {
  await DailyLearning.updateOne(
    { studentId, localDate, activeCount: { $gt: 0 } },
    { $inc: { activeCount: -1 } }
  );
}
