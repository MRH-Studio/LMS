import { jwtVerify } from 'jose';
import { config } from '../config.js';
import { Admission, Student } from '../models.js';
import { HttpError, asyncRoute } from '../errors.js';
import { findAdmissionCourse } from '../services/admissions.js';
import { isStudentAccountActive } from '../services/student-access.js';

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
  const student = await Student.findById(claims.sub)
    .select('_id admissionId studentId fullName name email course status admissionStatus provisioning');
  if (!student) throw new HttpError(401, 'Student account is no longer available.');
  if (!isStudentAccountActive(student)) {
    throw new HttpError(403, 'Your student account is inactive. Please contact the support team.');
  }
  const course = await findAdmissionCourse(student.course);
  if (!course) throw new HttpError(409, 'Your enrolled course is no longer available.');
  const admission = student.admissionId
    ? await Admission.findById(student.admissionId)
      .select('_id fullName email course paymentDetails paymentProofPath paymentProofImage')
    : null;
  req.admission = admission;
  req.student = {
    _id: student._id,
    studentId: student.studentId || student.email,
    fullName: student.fullName || student.name,
    email: student.email,
    courseId: course._id
  };
  next();
});
