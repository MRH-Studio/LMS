export function isStudentAccountActive(student) {
  const admissionStatus = typeof student?.admissionStatus === 'string'
    ? student.admissionStatus.trim().toLowerCase()
    : '';
  return typeof student?.status === 'string' &&
    student.status.trim().toLowerCase() === 'active' &&
    student.provisioning !== true &&
    admissionStatus !== 'rejected';
}
