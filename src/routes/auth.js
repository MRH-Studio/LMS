import { Router } from 'express';
import { SignJWT } from 'jose';
import { z } from 'zod';
import { config } from '../config.js';
import { HttpError, asyncRoute } from '../errors.js';
import { authenticate } from '../middleware/auth.js';
import { Student } from '../models.js';
import { findAdmissionCourse, getAvailableCourses } from '../services/admissions.js';
import { admissionPaymentProofUrl } from '../services/admission-files.js';
import { hashStudentPassword, verifyStudentPassword } from '../services/student-password.js';
import { isStudentAccountActive } from '../services/student-access.js';
import { prepareNextMuxLessonsForStudent } from '../services/mux.js';

const router = Router();
const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
  rememberMe: z.boolean().optional()
});
const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(10).max(128)
});
const courseSchema = z.object({ course: z.string().trim().min(1).max(120) });

function parseBody(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) throw new HttpError(400, result.error.issues[0]?.message || 'Invalid request body.');
  return result.data;
}

async function setSessionCookie(res, student, rememberMe = false) {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(student._id.toString())
    .setIssuer('mrh-studio-lms')
    .setIssuedAt()
    .setExpirationTime(rememberMe ? '30d' : '12h')
    .sign(new TextEncoder().encode(config.jwtSecret));
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: '/',
    ...(rememberMe ? { maxAge: 30 * 24 * 60 * 60 * 1000 } : {})
  });
}

router.post('/login', asyncRoute(async (req, res) => {
  const input = parseBody(loginSchema, req.body);
  const student = await Student.findOne({ email: input.email.toLowerCase() })
    .select('+passwordHash +passwordSalt _id admissionId studentId fullName name email course status admissionStatus provisioning');
  if (!student ||
      !(await verifyStudentPassword(input.password, student.passwordHash, student.passwordSalt))) {
    throw new HttpError(401, 'Email or password is incorrect.');
  }
  if (!isStudentAccountActive(student)) {
    throw new HttpError(403, 'Your student account is inactive. Please contact the support team.');
  }
  const course = await findAdmissionCourse(student.course);
  if (!course) throw new HttpError(409, 'Your enrolled course is no longer available.');
  void prepareNextMuxLessonsForStudent(course, student._id)
    .catch(error => console.error(`Unable to queue Mux preparation for student ${student._id}:`, error));
  await setSessionCookie(res, student, input.rememberMe === true);
  res.json({ student: { fullName: student.fullName || student.name, email: student.email } });
}));

router.get('/me', authenticate, asyncRoute(async (req, res) => {
  res.json({
    student: {
      fullName: req.student.fullName,
      email: req.student.email,
      courseId: req.student.courseId,
      course: req.admission?.course || req.student.course,
      paymentProofUrl: req.admission ? admissionPaymentProofUrl(req.admission) : null
    }
  });
}));

router.post('/password', authenticate, asyncRoute(async (req, res) => {
  const input = parseBody(passwordSchema, req.body);
  const student = await Student.findById(req.student._id).select('+passwordHash +passwordSalt');
  if (!student ||
      !(await verifyStudentPassword(input.currentPassword, student.passwordHash, student.passwordSalt))) {
    throw new HttpError(401, 'Current password is incorrect.');
  }
  Object.assign(student, await hashStudentPassword(input.newPassword));
  student.passwordUpdatedAt = new Date();
  await student.save();
  res.status(204).end();
}));

router.put('/course', authenticate, asyncRoute(async (req, res) => {
  const input = parseBody(courseSchema, req.body);
  const availableCourses = await getAvailableCourses();
  const course = availableCourses.find(item => item.slug === input.course);
  if (!course) throw new HttpError(400, 'Please select an available course.');
  const student = await Student.findById(req.student._id);
  if (!student) throw new HttpError(401, 'Student account is no longer available.');
  student.course = course.slug;
  await student.save();
  res.json({ course: { id: course.id, courseName: course.courseName } });
}));

router.post('/logout', (req, res) => {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: '/'
  });
  res.status(204).end();
});

export default router;
