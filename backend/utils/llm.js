import { GoogleGenAI } from '@google/genai';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const DEFAULT_GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

/**
 * Strip accidental markdown code fences from LLM output and parse JSON safely.
 */
function parseJsonResponse(rawText) {
  let cleaned = (rawText || '').trim();
  cleaned = cleaned
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    return {
      sql: typeof parsed.sql === 'string' ? parsed.sql.trim() : '',
      explanation: typeof parsed.explanation === 'string' ? parsed.explanation.trim() : '',
    };
  } catch {
    return {
      sql: cleaned,
      explanation: 'Explanation unavailable.',
    };
  }
}

async function callGroq(prompt, model = DEFAULT_GROQ_MODEL) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not set');
  }

  const response = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are an expert PostgreSQL SQL generator. Always respond with a valid JSON object containing exactly two string keys: "sql" and "explanation".',
        },
        {
          role: 'user',
          content: prompt,
        },
      ],
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`Groq API error (${response.status}): ${errBody}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content || '';
  return {
    ...parseJsonResponse(content),
    provider: 'groq',
    model,
  };
}

async function callGemini(prompt, model = DEFAULT_GEMINI_MODEL) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not set');
  }

  const ai = new GoogleGenAI({ apiKey });
  const result = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      systemInstruction:
        'You are an expert PostgreSQL SQL generator. Always respond with a valid JSON object containing exactly two string keys: "sql" and "explanation".',
      responseMimeType: 'application/json',
      temperature: 0,
    },
  });

  return {
    ...parseJsonResponse(result.text),
    provider: 'gemini',
    model,
  };
}

/**
 * Generate a structured { sql, explanation, provider, model } response.
 * Provider selection:
 *  - Respects LLM_PROVIDER env var ('groq' | 'gemini') if set
 *  - Otherwise prefers Groq when GROQ_API_KEY is configured, falling back to Gemini
 */
export async function generateSQL(prompt) {
  const preferred = (process.env.LLM_PROVIDER || '').toLowerCase();

  if (preferred === 'gemini') {
    return callGemini(prompt);
  }

  if (preferred === 'groq' || process.env.GROQ_API_KEY) {
    try {
      return await callGroq(prompt);
    } catch (groqErr) {
      if (process.env.GEMINI_API_KEY && preferred !== 'groq') {
        console.warn('Groq failed, falling back to Gemini:', groqErr.message);
        return callGemini(prompt);
      }
      throw groqErr;
    }
  }

  return callGemini(prompt);
}
