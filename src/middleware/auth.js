import { jwtVerify } from 'jose';
import { config } from '../config.js';
import { Student } from '../models.js';
import { HttpError, asyncRoute } from '../errors.js';

export const authenticate = asyncRoute(async (req, res, next) => {
  const token = req.cookies?.[config.cookieName];
  if (!token) throw new HttpError(401, 'Please sign in to continue.');
  let claims;
  try {
    const verified = await jwtVerify(token, new TextEncoder().encode(config.jwtSecret), {
      issuer: 'mrh-studio-lms',
      algorithms: ['HS256']
    });
    claims = verified.payload;
  } catch {
    throw new HttpError(401, 'Your session has expired. Please sign in again.');
  }
  const student = await Student.findById(claims.sub).select('_id studentId fullName email courseId');
  if (!student) throw new HttpError(401, 'Student account is no longer available.');
  req.student = student;
  next();
});
