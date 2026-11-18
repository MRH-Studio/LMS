import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { SignJWT } from 'jose';
import { z } from 'zod';
import { config } from '../config.js';
import { HttpError, asyncRoute } from '../errors.js';
import { authenticate } from '../middleware/auth.js';
import { Admission } from '../models.js';
import { findAdmissionCourse, getAvailableCourses } from '../services/admissions.js';
import { admissionPaymentProofUrl } from '../services/admission-files.js';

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
  const admission = await Admission.findOne({ email: input.email.toLowerCase() })
    .select('+passwordHash _id fullName email course');
  if (!admission?.passwordHash || !(await bcrypt.compare(input.password, admission.passwordHash))) {
    throw new HttpError(401, 'Email or password is incorrect.');
  }
  const course = await findAdmissionCourse(admission.course);
  if (!course) throw new HttpError(409, 'Your admitted course is no longer available.');
  await setSessionCookie(res, admission, input.rememberMe === true);
  res.json({ student: { fullName: admission.fullName, email: admission.email } });
}));

router.get('/me', authenticate, asyncRoute(async (req, res) => {
  res.json({
    student: {
      fullName: req.student.fullName,
      email: req.student.email,
      courseId: req.student.courseId,
      course: req.admission.course,
      paymentProofUrl: admissionPaymentProofUrl(req.admission)
    }
  });
}));

router.post('/password', authenticate, asyncRoute(async (req, res) => {
  const input = parseBody(passwordSchema, req.body);
  const admission = await Admission.findById(req.admission._id).select('+passwordHash');
  if (!admission?.passwordHash || !(await bcrypt.compare(input.currentPassword, admission.passwordHash))) {
    throw new HttpError(401, 'Current password is incorrect.');
  }
  admission.passwordHash = await bcrypt.hash(input.newPassword, 12);
  await admission.save();
  res.status(204).end();
}));

router.put('/course', authenticate, asyncRoute(async (req, res) => {
  const input = parseBody(courseSchema, req.body);
  const availableCourses = await getAvailableCourses();
  const course = availableCourses.find(item => item.slug === input.course);
  if (!course) throw new HttpError(400, 'Please select an available course.');
  const admission = await Admission.findById(req.admission._id);
  if (!admission) throw new HttpError(401, 'Admission account is no longer available.');
  admission.course = course.slug;
  await admission.save();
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
