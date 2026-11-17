import { config } from '../config.js';
import { HttpError } from '../errors.js';

function getAllowedEndpoint() {
  if (!config.nvidiaApiEndpoint || !config.nvidiaApiAllowedHosts.length) return null;
  try {
    const endpoint = new URL(config.nvidiaApiEndpoint);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
        (endpoint.port && endpoint.port !== '443') ||
        !config.nvidiaApiAllowedHosts.includes(endpoint.hostname.toLowerCase())) {
      return null;
    }
    return endpoint;
  } catch {
    return null;
  }
}

export function getAiConfigurationStatus() {
  const missing = [];
  if (!config.nvidiaApiKey) missing.push('NVIDIA_API_KEY');
  if (!config.nvidiaApiAllowedHosts.length) missing.push('NVIDIA_API_ALLOWED_HOSTS');
  if (!getAllowedEndpoint()) missing.push('NVIDIA_API_ENDPOINT');
  if (!config.nvidiaModel) missing.push('NVIDIA_MODEL');
  return { configured: missing.length === 0, missing };
}

function validateReport(report, questions) {
  if (!report || !Array.isArray(report.questionResults) || report.questionResults.length !== questions.length) {
    throw new HttpError(502, 'The AI provider returned an invalid evaluation report.');
  }
  const maxScore = questions.reduce((total, question) => total + Number(question.maxScore), 0);
  const expectedScores = new Map(questions.map(question => [question.id, Number(question.maxScore)]));
  const seen = new Set();
  for (const result of report.questionResults) {
    if (!result || typeof result !== 'object' || !expectedScores.has(result.questionId) || seen.has(result.questionId) ||
        !Number.isFinite(result.score) || result.score < 0 || result.score > expectedScores.get(result.questionId) ||
        typeof result.explanation !== 'string' || typeof result.correctAnswer !== 'string' ||
        !Array.isArray(result.mistakes) || !result.mistakes.every(item => typeof item === 'string') ||
        !Array.isArray(result.improvements) || !result.improvements.every(item => typeof item === 'string')) {
      throw new HttpError(502, 'The AI provider returned an invalid question result.');
    }
    seen.add(result.questionId);
  }
  const summedScore = report.questionResults.reduce((sum, item) => sum + item.score, 0);
  if (!Number.isFinite(report.totalScore) || report.totalScore < 0 || report.totalScore > maxScore ||
      Math.abs(report.totalScore - summedScore) > 0.01) {
    throw new HttpError(502, 'The AI provider returned a score outside the configured rubric.');
  }
  if (seen.size !== expectedScores.size || typeof report.overallPerformance !== 'string' ||
      !Array.isArray(report.learningRecommendations) ||
      !report.learningRecommendations.every(item => typeof item === 'string')) {
    throw new HttpError(502, 'The AI provider returned an incomplete evaluation report.');
  }
  return { ...report, maxScore };
}

export async function evaluateSubmission({ courseName, lessonTitle, practice, answers }) {
  const status = getAiConfigurationStatus();
  if (!status.configured) {
    throw new HttpError(503, `NVIDIA evaluation is not configured. Missing: ${status.missing.join(', ')}.`);
  }
  const endpoint = getAllowedEndpoint();
  if (!endpoint) throw new HttpError(503, 'NVIDIA_API_ENDPOINT must use HTTPS and an allow-listed host.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.nvidiaRequestTimeoutMs);
  try {
    const response = await fetch(config.nvidiaApiEndpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.nvidiaApiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: config.nvidiaModel,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'Evaluate the student answers strictly against the supplied questions and rubrics. Do not claim code was executed or tests were run. Return only JSON with keys totalScore, overallPerformance, learningRecommendations (array of strings), and questionResults (array with questionId, score, explanation, correctAnswer, mistakes (array of strings), improvements (array of strings)). Scores must not exceed each question maxScore.'
          },
          {
            role: 'user',
            content: JSON.stringify({ courseName, lessonTitle, questions: practice.questions, answers })
          }
        ]
      }),
      signal: controller.signal,
      redirect: 'error'
    });
    if (!response.ok) {
      console.error(`NVIDIA evaluation request failed (${response.status}).`);
      throw new HttpError(502, 'The configured NVIDIA evaluation provider rejected the request.');
    }
    const payload = await response.json();
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new HttpError(502, 'The NVIDIA API response did not contain an evaluation.');
    let report;
    try {
      report = JSON.parse(content);
    } catch {
      throw new HttpError(502, 'The NVIDIA API returned a report that was not valid JSON.');
    }
    return validateReport(report, practice.questions);
  } catch (error) {
    if (error.name === 'AbortError') throw new HttpError(504, 'The AI evaluation request timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
