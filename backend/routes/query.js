import express from 'express';
import { GoogleGenAI } from '@google/genai';
import pool from '../db/pool.js'; 
import authenticateToken from '../middleware/auth.js'; 
import { Parser } from 'node-sql-parser';

const sqlParser = new Parser();

const router = express.Router();

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { user_text, schema_id, schema_context } = req.body;

    let finalSchemaContext = schema_context || "No schema provided";

    // FIX : If the user selected a saved schema, fetch the text from database
    if(schema_id) {
      const currentUserId = req.user.id || req.user.userId;
      const schemaResult = await pool.query(
        'SELECT schema_text FROM saved_schemas WHERE id = $1 AND user_id = $2',
        [schema_id, currentUserId]
      );

      // If we found the saved schema in the database, use its text from the AI prompt
      if(schemaResult.rows.length > 0) {
        finalSchemaContext = schemaResult.rows[0].schema_context;
      }
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    const prompt = `
      You are an expert SQL generator.
      Database Schema:
      ${finalSchemaContext}

      User Question:
      ${user_text}

      Task: Write the PostgreSQL query to answer the user's question.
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
    
    // Clean up markdown formatting if Gemini accidentally includes it
    rawResponse = rawResponse.replace(/^```json\n/, '').replace(/\n```$/, '').replace(/^```\n/, '');

    let parsedData;
    try {
      parsedData = JSON.parse(rawResponse);
    } catch (e) {
      // Fallback in case the AI fails the JSON structure
      parsedData = { sql: rawResponse, explanation: "Explanation unavailable." };
    }

    const generatedSql = parsedData.sql.trim();
    const explanation = parsedData.explanation;

    // Validate the SQL structure 
    let isSyntaxValid = true;
    let syntaxError = null;
    try{
      sqlParser.astify(generatedSql);
    }catch(err){
      isSyntaxValid = false;
      syntaxError = "Parser Warning: Potential syntax error detected.";
    }

    const currentUserId = req.user.id || req.user.userId;

    if (!currentUserId) {
      console.error("Token payload:", req.user);
      return res.status(401).json({ error: "User identity could not be verified from token." });
    }

    // Save strictly the SQL to the history database
    const newHistory = await pool.query(
      'INSERT INTO query_history (user_id, user_text, generated_sql) VALUES ($1, $2, $3) RETURNING *',
      [currentUserId, user_text, generatedSql]
    );

    res.json({ 
      history: newHistory.rows[0], 
      sql: generatedSql,
      explanation: explanation,
      isValid: isSyntaxValid,
      validationError: syntaxError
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