import { Course } from '../models.js';
import { COURSE_MOUNTS } from '../course-mounts.js';

export function courseSlug(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function isMountedCourse(course) {
  const mount = COURSE_MOUNTS.find(item => item.courseId === String(course._id));
  return Boolean(mount && course.localPath === mount.localPath);
}

export async function getAvailableCourses() {
  const courses = await Course.find({})
    .select('_id courseName localPath slug courseSlug')
    .lean();
  return courses
    .filter(isMountedCourse)
    .map(course => ({
      id: course._id,
      courseName: course.courseName,
      slug: courseSlug(course.courseSlug || course.slug || course.courseName)
    }))
    .sort((a, b) => a.courseName.localeCompare(b.courseName));
}

export async function findAdmissionCourse(courseReference) {
  const slug = courseSlug(courseReference);
  if (!slug) return null;
  const courses = await getAvailableCourses();
  const match = courses.find(course => course.slug === slug);
  return match ? Course.findById(match.id).select('_id courseName localPath') : null;
}
