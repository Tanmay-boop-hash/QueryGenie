import express from 'express';
import { GoogleGenAI } from '@google/genai';
import pool from '../db/pool.js'; 
import authenticateToken from '../middleware/auth.js'; 
import { validateSQL } from '../utils/sqlValidator.js';

const router = express.Router();
const MAX_RETRIES = 2;

router.post('/', authenticateToken, async (req, res) => {
  const startedAt = Date.now();
  try {
    const { user_text, schema_id, schema_context } = req.body;

    let finalSchemaContext = schema_context || "No schema provided";

    // If the user selected a saved schema, fetch its text from the database
    if (schema_id) {
      const currentUserId = req.user.id || req.user.userId;
      const schemaResult = await pool.query(
        'SELECT schema_text FROM saved_schemas WHERE id = $1 AND user_id = $2',
        [schema_id, currentUserId]
      );

      if (schemaResult.rows.length > 0) {
        finalSchemaContext = schemaResult.rows[0].schema_text;
      }
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    let generatedSql = '';
    let explanation = '';
    let validation = null;
    let attempts = 0;
    let feedbackErrors = [];

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      attempts = attempt + 1;

      const correctionBlock =
        feedbackErrors.length > 0
          ? `
      Previous attempt FAILED validation with these exact errors:
      - ${feedbackErrors.join('\n      - ')}
      Fix every error above. Use ONLY tables and columns defined in the Database Schema.
      Return a single read-only SELECT query.
      `
          : '';

      const prompt = `
      You are an expert PostgreSQL SQL generator.
      Database Schema:
      ${finalSchemaContext}

      User Question:
      ${user_text}
      ${correctionBlock}
      Task: Write a single read-only PostgreSQL SELECT query to answer the user's question.
      Never generate DROP, DELETE, UPDATE, INSERT, ALTER, TRUNCATE, or multiple statements.
      Return EXACTLY a raw JSON object. Do not include markdown formatting, backticks, or any conversational text.
      Format exactly like this:
      {
        "sql": "SELECT ...",
        "explanation": "A short 1-2 sentence explanation of the logic used."
      }
    `;

      const result = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt
      });

      let rawResponse = result.text.trim();
      rawResponse = rawResponse.replace(/^```json\n/, '').replace(/\n```$/, '').replace(/^```\n/, '');

      let parsedData;
      try {
        parsedData = JSON.parse(rawResponse);
      } catch {
        parsedData = { sql: rawResponse, explanation: "Explanation unavailable." };
      }

      generatedSql = (parsedData.sql || '').trim();
      explanation = parsedData.explanation || '';

      validation = validateSQL(generatedSql, finalSchemaContext);

      if (validation.valid) {
        break;
      }

      // Do not retry if the user explicitly asked for a destructive statement and model returned one
      feedbackErrors = validation.errors;
    }

    const currentUserId = req.user.id || req.user.userId;

    if (!currentUserId) {
      console.error("Token payload:", req.user);
      return res.status(401).json({ error: "User identity could not be verified from token." });
    }

    const latencyMs = Date.now() - startedAt;

    // Save strictly the SQL to the history database
    const newHistory = await pool.query(
      'INSERT INTO query_history (user_id, user_text, generated_sql) VALUES ($1, $2, $3) RETURNING *',
      [currentUserId, user_text, generatedSql]
    );

    res.json({ 
      history: newHistory.rows[0], 
      sql: generatedSql,
      explanation: explanation,
      validation: {
        ...validation,
        attempts,
        retries: attempts - 1,
        latencyMs,
      }
    });

  } catch (error) {
    console.error("Error generating SQL:", error);
    res.status(500).json({ error: "Failed to generate SQL" });
  }
});

// --- GET: Fetch user's query history ---
router.get('/history', authenticateToken, async (req, res) => {
  try {
    const currentUserId = req.user.id || req.user.userId;
    
    const history = await pool.query(
      'SELECT * FROM query_history WHERE user_id = $1 ORDER BY created_at DESC',
      [currentUserId]
    );
    
    res.json(history.rows);
  } catch (error) {
    console.error("Error fetching history:", error);
    res.status(500).json({ error: "Failed to fetch history" });
  }
});

export default router;