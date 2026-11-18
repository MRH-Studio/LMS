import { jwtVerify } from 'jose';
import { config } from '../config.js';
import { Admission } from '../models.js';
import { HttpError, asyncRoute } from '../errors.js';
import { findAdmissionCourse } from '../services/admissions.js';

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
  const admission = await Admission.findById(claims.sub)
    .select('_id fullName email course paymentDetails paymentProofPath paymentProofImage');
  if (!admission) throw new HttpError(401, 'Admission account is no longer available.');
  const course = await findAdmissionCourse(admission.course);
  if (!course) throw new HttpError(409, 'Your admitted course is no longer available.');
  req.admission = admission;
  req.student = {
    _id: admission._id,
    studentId: admission.email,
    fullName: admission.fullName,
    email: admission.email,
    courseId: course._id
  };
  next();
});
