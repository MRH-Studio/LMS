import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../config.js';
import { evaluateSubmission } from './ai.js';

const request = {
  courseName: 'Test course',
  lessonTitle: 'Test lesson',
  practice: { questions: [{ id: 'q1', maxScore: 5 }] },
  answers: { q1: 'Test answer' }
};

function configureProvider(endpoint, allowedHosts) {
  const previous = {
    nvidiaApiKey: config.nvidiaApiKey,
    nvidiaApiEndpoint: config.nvidiaApiEndpoint,
    nvidiaApiAllowedHosts: config.nvidiaApiAllowedHosts,
    nvidiaModel: config.nvidiaModel
  };
  config.nvidiaApiKey = 'test-key';
  config.nvidiaApiEndpoint = endpoint;
  config.nvidiaApiAllowedHosts = allowedHosts;
  config.nvidiaModel = 'test-model';
  return () => Object.assign(config, previous);
}

test('rejects an endpoint host that is not explicitly allow-listed', async t => {
  const restore = configureProvider('https://unapproved.example/v1/chat/completions', ['integrate.api.nvidia.com']);
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('Unexpected request.');
  };
  t.after(() => {
    restore();
    globalThis.fetch = originalFetch;
  });

  await assert.rejects(evaluateSubmission(request), error => error.status === 503);
  assert.equal(fetchCalled, false);
});

test('sends allow-listed HTTPS requests without following redirects', async t => {
  const restore = configureProvider('https://integrate.api.nvidia.com/v1/chat/completions', ['integrate.api.nvidia.com']);
  const originalFetch = globalThis.fetch;
  let requestOptions;
  const report = {
    totalScore: 5,
    overallPerformance: 'Complete',
    learningRecommendations: [],
    questionResults: [{
      questionId: 'q1',
      score: 5,
      explanation: 'Complete answer.',
      correctAnswer: 'Expected answer.',
      mistakes: [],
      improvements: []
    }]
  };
  globalThis.fetch = async (_url, options) => {
    requestOptions = options;
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(report) } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => {
    restore();
    globalThis.fetch = originalFetch;
  });

  const result = await evaluateSubmission(request);

  assert.equal(result.totalScore, 5);
  assert.equal(requestOptions.redirect, 'error');
});

test('does not write upstream error bodies to logs', async t => {
  const restore = configureProvider('https://integrate.api.nvidia.com/v1/chat/completions', ['integrate.api.nvidia.com']);
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  let logText = '';
  globalThis.fetch = async () => new Response('provider response may contain private data', { status: 500 });
  console.error = (...parts) => { logText += parts.join(' '); };
  t.after(() => {
    restore();
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  });

  await assert.rejects(evaluateSubmission(request), error => error.status === 502);
  assert.doesNotMatch(logText, /private data/);
});
