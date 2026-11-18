import assert from 'node:assert/strict';
import test from 'node:test';
import { isStudentAccountActive } from './student-access.js';

test('allows only active, fully provisioned student accounts', () => {
  assert.equal(isStudentAccountActive({ status: 'Active', provisioning: false }), true);
  assert.equal(isStudentAccountActive({ status: 'inactive' }), false);
  assert.equal(isStudentAccountActive({ status: 'Active', provisioning: true }), false);
  assert.equal(isStudentAccountActive({ status: 'Active', admissionStatus: 'Rejected' }), false);
  assert.equal(isStudentAccountActive({}), false);
});
