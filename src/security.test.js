import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { app } from './server.js';
import { Admission, Course, Student } from './models.js';

test('serves local portal scripts with a strict script policy', async t => {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const portalResponse = await fetch(`${baseUrl}/portal`);
  assert.equal(portalResponse.status, 200);
  const portal = await portalResponse.text();
  const policy = portalResponse.headers.get('content-security-policy');
  assert.match(policy, /script-src 'self'/);
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-/);
  assert.doesNotMatch(portal, /<script\b[^>]*\bsrc=["']https?:/i);
  assert.doesNotMatch(portal, /\son[a-z]+\s*=/i);
  assert.match(portal, /<video\b[^>]*\bcontrols\b[^>]*\bpreload="metadata"[^>]*\bplaysinline\b/i);

  for (const asset of ['/vendor/lucide.min.js']) {
    const response = await fetch(`${baseUrl}${asset}`, { method: 'HEAD' });
    assert.equal(response.status, 200, `${asset} should be served locally`);
  }
  for (const path of ['/.env', '/Streamlined%20Student%20Login%20Interface.png']) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 404, `${path} must not be served by the application`);
  }
});

test('uses the existing LMS and admissions collections', () => {
  assert.equal(Course.collection.name, 'LMS');
  assert.equal(Admission.collection.name, 'admissions');
  assert.equal(Student.collection.name, 'students');
});

test('login page does not expose account creation', async t => {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.doesNotMatch(html, /register-form|Create an account|Create Student Account/i);
});

test('every portal data-action has a client-side handler', async () => {
  const portal = await fs.readFile(new URL('../portal.html', import.meta.url), 'utf8');
  const client = await fs.readFile(new URL('../public/client/portal.js', import.meta.url), 'utf8');
  const htmlActions = [...portal.matchAll(/data-action="([^"]+)"/g)].map((match) => match[1]);
  const mapStart = client.indexOf('const clickActions = {');
  const mapEnd = client.indexOf('\n};', mapStart);
  assert.notEqual(mapStart, -1);
  assert.notEqual(mapEnd, -1);
  const clientActions = [...client.slice(mapStart, mapEnd).matchAll(/'([^']+)':/g)].map((match) => match[1]);
  const htmlInputs = [...portal.matchAll(/data-input-action="([^"]+)"/g)].map((match) => match[1]);
  const clientInputs = [...client.matchAll(/target\.dataset\.inputAction === '([^']+)'/g)].map((match) => match[1]);

  assert.deepEqual([...new Set(clientActions)].sort(), [...new Set(htmlActions)].sort());
  assert.deepEqual([...new Set(clientInputs)].sort(), [...new Set(htmlInputs)].sort());
});
