function storedPaymentPaths(admission) {
  const details = admission?.paymentDetails || {};
  return [details.paymentProofPath, admission?.paymentProofPath, details.paymentProofImage, admission?.paymentProofImage]
    .filter(value => typeof value === 'string')
    .map(value => value.startsWith('/api/uploads/') ? value.slice('/api/uploads/'.length) : value)
    .map(value => value.replaceAll('\\', '/').replace(/^\/+/, ''));
}

function isValidPaymentProofPath(value) {
  const parts = value.split('/');
  return parts.length === 4 && parts[0] === 'Payments' && parts[2] === 'payment-proofs' &&
    parts.every(part => part && part !== '.' && part !== '..') &&
    value === value.normalize('NFC');
}

export function admissionPaymentProofUrl(admission) {
  const relativePath = storedPaymentPaths(admission).find(isValidPaymentProofPath);
  if (!relativePath) return null;
  return `/api/uploads/${relativePath.split('/').map(encodeURIComponent).join('/')}`;
}

export function isAdmissionPaymentProof(admission, relativePath) {
  return isValidPaymentProofPath(relativePath) && storedPaymentPaths(admission).includes(relativePath);
}
