import mongoose from 'mongoose';

const { Schema } = mongoose;

const courseSchema = new Schema({
  courseName: { type: String, required: true, trim: true },
  localPath: { type: String, required: true, trim: true }
}, { strict: false });

const studentSchema = new Schema({
  admissionId: String,
  studentId: { type: String, trim: true },
  fullName: { type: String, trim: true, maxlength: 120 },
  name: { type: String, trim: true, maxlength: 120 },
  email: { type: String, trim: true, lowercase: true },
  course: { type: String, trim: true },
  status: { type: String, trim: true },
  admissionStatus: { type: String, trim: true },
  provisioning: Boolean,
  passwordHash: { type: String, select: false },
  passwordSalt: { type: String, select: false },
  passwordUpdatedAt: Date
}, { strict: false, collection: 'students', autoIndex: false });

const admissionSchema = new Schema({
  fullName: { type: String, trim: true, maxlength: 120 },
  email: { type: String, trim: true, lowercase: true },
  course: { type: String, trim: true },
  paymentDetails: Schema.Types.Mixed,
  paymentProofPath: String,
  paymentProofImage: String
}, { strict: false, collection: 'admissions', autoIndex: false });

const lessonProgressSchema = new Schema({
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  lessonId: { type: String, required: true },
  completed: { type: Boolean, default: false },
  watchedSeconds: { type: Number, default: 0, min: 0 },
  lastPositionSeconds: { type: Number, default: 0, min: 0 },
  completedAt: Date
}, { timestamps: true });
lessonProgressSchema.index({ studentId: 1, courseId: 1, lessonId: 1 }, { unique: true });

const dailyLearningSchema = new Schema({
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  localDate: { type: String, required: true },
  completedCount: { type: Number, default: 0, min: 0, max: 3 },
  activeCount: { type: Number, default: 0, min: 0, max: 3 }
}, { timestamps: true });
dailyLearningSchema.index({ studentId: 1, localDate: 1 }, { unique: true });

const playbackSessionSchema = new Schema({
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  lessonId: { type: String, required: true },
  localDate: { type: String, required: true },
  quotaExempt: { type: Boolean, default: false },
  maxPositionSeconds: { type: Number, default: 0, min: 0 },
  watchedSeconds: { type: Number, default: 0, min: 0 },
  lastReportedAt: Date,
  completedAt: Date,
  releasedAt: Date
}, { timestamps: true });
playbackSessionSchema.index({ studentId: 1, createdAt: -1 });
playbackSessionSchema.index({ studentId: 1, courseId: 1, lessonId: 1, localDate: 1 });

const muxMappingSchema = new Schema({
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  lessonId: { type: String, required: true },
  assetId: { type: String, trim: true },
  playbackId: { type: String, trim: true },
  policy: { type: String, enum: ['public', 'signed'], default: 'signed' },
  status: { type: String, enum: ['uploading', 'ready', 'error', 'deleting', 'deleted'], default: 'ready' }
}, { timestamps: true });
muxMappingSchema.index({ courseId: 1, lessonId: 1 }, { unique: true });

const practiceSubmissionSchema = new Schema({
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  lessonId: { type: String, required: true },
  answers: { type: Schema.Types.Mixed, required: true },
  submittedAt: { type: Date, default: Date.now },
  evaluationStatus: { type: String, enum: ['pending', 'complete', 'failed'], default: 'pending' },
  evaluationReport: Schema.Types.Mixed,
  evaluationError: String
}, { timestamps: true });
practiceSubmissionSchema.index({ studentId: 1, courseId: 1, submittedAt: -1 });

const activitySchema = new Schema({
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  type: { type: String, enum: ['bookmark', 'note', 'rating', 'favorite'], required: true },
  lessonId: String,
  text: { type: String, maxlength: 5000 },
  timestampSeconds: { type: Number, min: 0 },
  rating: { type: Number, min: 1, max: 5 }
}, { timestamps: true });
activitySchema.index({ studentId: 1, courseId: 1, type: 1, createdAt: -1 });
activitySchema.index({ studentId: 1, courseId: 1, lessonId: 1, type: 1, createdAt: -1 });
activitySchema.index(
  { studentId: 1, courseId: 1, lessonId: 1, type: 1 },
  { unique: true, partialFilterExpression: { type: 'bookmark' } }
);
activitySchema.index(
  { studentId: 1, courseId: 1, type: 1 },
  { unique: true, partialFilterExpression: { type: { $in: ['favorite', 'rating'] } } }
);

export const Course = mongoose.models.Course || mongoose.model('Course', courseSchema, 'LMS');
export const Student = mongoose.models.Student || mongoose.model('Student', studentSchema, 'students');
export const Admission = mongoose.models.Admission || mongoose.model('Admission', admissionSchema, 'admissions');
export const LessonProgress = mongoose.models.LessonProgress || mongoose.model('LessonProgress', lessonProgressSchema);
export const DailyLearning = mongoose.models.DailyLearning || mongoose.model('DailyLearning', dailyLearningSchema);
export const PlaybackSession = mongoose.models.PlaybackSession || mongoose.model('PlaybackSession', playbackSessionSchema);
export const MuxMapping = mongoose.models.MuxMapping || mongoose.model('MuxMapping', muxMappingSchema);
export const PracticeSubmission = mongoose.models.PracticeSubmission || mongoose.model('PracticeSubmission', practiceSubmissionSchema);
export const StudentActivity = mongoose.models.StudentActivity || mongoose.model('StudentActivity', activitySchema);
