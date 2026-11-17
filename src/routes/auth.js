import { Router } from 'express';
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SignJWT } from 'jose';
import { z } from 'zod';
import { config } from '../config.js';
import { HttpError, asyncRoute } from '../errors.js';
import { authenticate } from '../middleware/auth.js';
import { Course, Student } from '../models.js';

const router = Router();
const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
  courseId: z.string().regex(/^[a-f\d]{24}$/i)
});
const loginSchema = z.object({
  studentId: z.string().trim().min(3).max(40),
  password: z.string().min(1).max(128),
  rememberMe: z.boolean().optional()
});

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

async function generateStudentId() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = `MRH${String(randomInt(100000, 1000000))}`;
    if (!(await Student.exists({ studentId: candidate }))) return candidate;
  }
  throw new HttpError(503, 'Unable to allocate a Student ID right now. Please try again.');
}

router.post('/register', asyncRoute(async (req, res) => {
  const input = parseBody(registerSchema, req.body);
  const course = await Course.findById(input.courseId).select('_id courseName localPath');
  if (!course) throw new HttpError(400, 'Please select an available course.');
  const email = input.email.toLowerCase();
  if (await Student.exists({ email })) throw new HttpError(409, 'An account already exists for this email.');

  const passwordHash = await bcrypt.hash(input.password, 12);
  let student;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      student = await Student.create({
        studentId: await generateStudentId(),
        fullName: input.fullName,
        email,
        passwordHash,
        courseId: course._id
      });
      break;
    } catch (error) {
      if (error.code !== 11000 || error.keyPattern?.email) throw new HttpError(409, 'An account already exists for this email.');
    }
  }
  if (!student) throw new HttpError(503, 'Unable to complete registration. Please try again.');
  await setSessionCookie(res, student);
  res.status(201).json({
    student: { studentId: student.studentId, fullName: student.fullName, email: student.email },
    course: { id: course._id, courseName: course.courseName }
  });
}));

router.post('/login', asyncRoute(async (req, res) => {
  const input = parseBody(loginSchema, req.body);
  const student = await Student.findOne({ studentId: input.studentId.toUpperCase() })
    .select('+passwordHash studentId fullName email courseId');
  if (!student || !(await bcrypt.compare(input.password, student.passwordHash))) {
    throw new HttpError(401, 'Student ID or password is incorrect.');
  }
  await setSessionCookie(res, student, input.rememberMe === true);
  res.json({ student: { studentId: student.studentId, fullName: student.fullName, email: student.email } });
}));

router.get('/me', authenticate, asyncRoute(async (req, res) => {
  res.json({
    student: {
      studentId: req.student.studentId,
      fullName: req.student.fullName,
      email: req.student.email
    }
  });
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
