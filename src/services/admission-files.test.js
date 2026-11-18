import assert from 'node:assert/strict';
import test from 'node:test';
import { admissionPaymentProofUrl, isAdmissionPaymentProof } from './admission-files.js';

test('payment proof links only expose the exact path recorded on the admission', () => {
  const admission = {
    paymentDetails: {
      paymentProofImage: '/api/uploads/Payments/6afd283607ad41ad979e931e/payment-proofs/proof image.jpeg'
    }
  };
  const path = 'Payments/6afd283607ad41ad979e931e/payment-proofs/proof image.jpeg';

  assert.equal(admissionPaymentProofUrl(admission), '/api/uploads/Payments/6afd283607ad41ad979e931e/payment-proofs/proof%20image.jpeg');
  assert.equal(isAdmissionPaymentProof(admission, path), true);
  assert.equal(isAdmissionPaymentProof(admission, 'Payments/another/payment-proofs/proof.jpeg'), false);
  assert.equal(isAdmissionPaymentProof(admission, 'Payments/../payment-proofs/proof.jpeg'), false);
});
