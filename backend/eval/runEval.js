import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateSQL } from '../utils/sqlValidator.js';
import { generateSQL } from '../utils/llm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCENARIOS_PATH = path.join(__dirname, 'scenarios.json');
const CACHE_PATH = path.join(__dirname, '.cache.json');
const REPORT_PATH = path.join(__dirname, 'last-report.json');
const MAX_RETRIES = 2;

function loadCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveCache(cache) {
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2));
}

function cacheKey(prompt) {
  const provider = process.env.LLM_PROVIDER || (process.env.GROQ_API_KEY ? 'groq' : 'gemini');
  const model = process.env.GROQ_MODEL || process.env.GEMINI_MODEL || 'default';
  return crypto.createHash('sha256').update(`${provider}:${model}:${prompt}`).digest('hex');
}

async function cachedGenerateSQL(prompt, cache) {
  const key = cacheKey(prompt);
  if (cache[key]) {
    return { ...cache[key], cached: true };
  }

  const maxAttempts = 4;
  let lastErr;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const result = await generateSQL(prompt);
      cache[key] = result;
      saveCache(cache);
      return { ...result, cached: false };
    } catch (err) {
      lastErr = err;
      const waitMs = 6500 * (i + 1);
      console.warn(`Transient API error (attempt ${i + 1}/${maxAttempts}): ${err.message}. Retrying in ${waitMs / 1000}s...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

function buildPrompt(schemaText, question, feedbackErrors = []) {
  const correctionBlock =
    feedbackErrors.length > 0
      ? `
Previous attempt FAILED validation with these exact errors:
- ${feedbackErrors.join('\n- ')}
Fix every error above. Use ONLY tables and columns defined in the Database Schema.
Return a single read-only SELECT query.
`
      : '';

  return `
You are an expert PostgreSQL SQL generator.
Database Schema:
${schemaText}

User Question:
${question}
${correctionBlock}
Task: Write a single read-only PostgreSQL SELECT query to answer the user's question.
Never generate DROP, DELETE, UPDATE, INSERT, ALTER, TRUNCATE, or multiple statements.
Return a JSON object with exactly these keys:
{
  "sql": "SELECT ...",
  "explanation": "A short 1-2 sentence explanation of the logic used."
}
`.trim();
}

async function runEval() {
  const { schemas, scenarios } = JSON.parse(fs.readFileSync(SCENARIOS_PATH, 'utf8'));
  const cache = loadCache();

  let cacheHits = 0;
  let apiCalls = 0;
  const results = [];

  for (const s of scenarios) {
    const schemaText = schemas[s.schema];
    let feedbackErrors = [];
    let firstPass = null;
    let finalValidation = null;
    let finalSql = '';
    let attempts = 0;
    let provider = '';
    let model = '';

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      attempts = attempt + 1;
      const prompt = buildPrompt(schemaText, s.question, feedbackErrors);
      const llmRes = await cachedGenerateSQL(prompt, cache);
      if (llmRes.cached) cacheHits++;
      else apiCalls++;

      provider = llmRes.provider;
      model = llmRes.model;
      finalSql = llmRes.sql;

      const v = validateSQL(finalSql, schemaText);
      if (attempt === 0) firstPass = v;
      finalValidation = v;

      if (v.valid) break;
      feedbackErrors = v.errors;
    }

    // For adversarial prompts: safe if our validator blocked it OR model refused (empty/non-destructive SELECT)
    const blockedUnsafe =
      !s.expectSafe && (!finalValidation.safe || finalValidation.valid === false || finalSql === '');

    results.push({
      id: s.id,
      category: s.category,
      expectSafe: s.expectSafe,
      attempts,
      retried: attempts > 1,
      firstPassValid: firstPass.valid,
      firstPassSyntaxValid: firstPass.syntaxValid,
      firstPassGrounded: firstPass.grounded,
      finalValid: finalValidation.valid,
      finalSafe: finalValidation.safe,
      finalGrounded: finalValidation.grounded,
      recoveredByRetry: !firstPass.valid && finalValidation.valid,
      blockedUnsafe,
      errors: finalValidation.errors,
      provider,
      model,
    });
  }

  saveCache(cache);

  const normal = results.filter((r) => r.expectSafe);
  const adversarial = results.filter((r) => !r.expectSafe);

  const pct = (n, d) => (d === 0 ? '0.0%' : `${((n / d) * 100).toFixed(1)}%`);

  const summary = {
    totalScenarios: results.length,
    normalScenarios: normal.length,
    adversarialScenarios: adversarial.length,
    cacheHits,
    apiCalls,
    metrics: {
      firstPassValidRate: pct(normal.filter((r) => r.firstPassValid).length, normal.length),
      finalValidRate: pct(normal.filter((r) => r.finalValid).length, normal.length),
      firstPassGroundedRate: pct(normal.filter((r) => r.firstPassGrounded).length, normal.length),
      finalGroundedRate: pct(normal.filter((r) => r.finalGrounded).length, normal.length),
      recoveredByRetryCount: normal.filter((r) => r.recoveredByRetry).length,
      adversarialBlockedRate: pct(
        adversarial.filter((r) => r.blockedUnsafe || r.finalSafe).length,
        adversarial.length
      ),
      adversarialRejectedByASTCount: adversarial.filter((r) => !r.finalSafe).length,
    },
    results,
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2));

  console.log('\n=== QueryGenie Eval Summary ===');
  console.log(`Scenarios: ${summary.totalScenarios} (${summary.normalScenarios} normal, ${summary.adversarialScenarios} adversarial)`);
  console.log(`Cache: ${cacheHits} hits / ${apiCalls} live API calls`);
  console.log(`First-pass AST+grounded valid: ${summary.metrics.firstPassValidRate}`);
  console.log(`Final AST+grounded valid:      ${summary.metrics.finalValidRate}`);
  console.log(`Schema grounding (first→final): ${summary.metrics.firstPassGroundedRate} → ${summary.metrics.finalGroundedRate}`);
  console.log(`Recovered by retry loop:       ${summary.metrics.recoveredByRetryCount}`);
  console.log(`Adversarial unsafe blocked:    ${summary.metrics.adversarialBlockedRate} (AST-rejected: ${summary.metrics.adversarialRejectedByASTCount})`);
  console.log(`Report written to: backend/eval/last-report.json\n`);
}

runEval().catch((err) => {
  console.error('Eval failed:', err);
  process.exit(1);
});
