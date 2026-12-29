# QueryGenie

**Schema-grounded, AST-validated Natural Language → PostgreSQL generator.**

QueryGenie translates plain-English questions into read-only PostgreSQL queries, deterministically validates every generated query via AST parsing against the user's DDL schema, and runs a bounded self-correction retry loop before returning results.

[Live Demo](https://query-genie-nine.vercel.app/)

<p align="center">
  <img src="./frontend/public/demo.png" alt="QueryGenie SQL Workspace" width="90%">
</p>

---

## Why This Isn't Just an LLM Wrapper

Most NL→SQL demos concatenate a prompt and return raw model output. QueryGenie adds a deterministic verification layer around the LLM:

1. **AST Syntax Validation (`node-sql-parser`)** — Parses generated SQL in PostgreSQL dialect before returning it.
2. **Read-Only Safety Gate** — Blocks multi-statement injections (`; DROP TABLE ...`) and non-`SELECT` statements (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `TRUNCATE`).
3. **Schema Grounding Check** — Parses `CREATE TABLE` DDL (`parseSchemaDDL`) and verifies every referenced table and column exists in the selected schema.
4. **Bounded Self-Correction Loop** — Feeds exact validator errors back to the LLM for up to 2 retries when syntax or grounding checks fail.
5. **Dual-Provider LLM Adapter** — Uses **Groq** (`openai/gpt-oss-120b`) with structured JSON mode by default and automatically falls back to **Gemini** (`gemini-2.5-flash`) on rate limits or transient errors.

---

## Evaluation Results

Measured across **25 scenarios** (20 normal + 5 adversarial) over 2 PostgreSQL schemas (`ecommerce`, `saas`) using a cached eval harness (`npm run eval`):

| Metric | Result |
|---|---|
| Total scenarios | **25** (20 normal, 5 adversarial) |
| First-pass AST + schema-grounded valid | **75.0%** (15/20) |
| Final AST + schema-grounded valid (after retry) | **95.0%** (19/20) |
| Schema grounding (first pass → final) | **75.0% → 95.0%** |
| Recovered by bounded self-correction loop | **4 queries (+20.0%)** |
| Adversarial / destructive queries blocked | **100.0%** (5/5) |

---

## Architecture

```text
React 19 + Vite (Vercel)
  │  Bearer JWT (Axios interceptor)
  ▼
Express 5 REST API (Render)
  ├── /api/auth      — bcrypt + 7-day JWT auth
  ├── /api/schemas   — Save & load PostgreSQL DDL schemas
  ├── /api/query     — NL→SQL generation, AST validation, retry loop, history
  └── /health        — Lightweight uptime check
        │
        ├── utils/llm.js          — Groq JSON mode → Gemini fallback
        ├── utils/sqlValidator.js — node-sql-parser AST safety & DDL grounding
        └── db/pool.js            — Neon PostgreSQL (users, saved_schemas, query_history)
```

---

## Tech Stack

- **Frontend:** React 19, Vite, Tailwind CSS v4, React Router, Axios
- **Backend:** Node.js, Express 5, `node-sql-parser`, JWT, bcryptjs
- **AI / Eval:** Groq API (`openai/gpt-oss-120b`), Google Gemini (`gemini-2.5-flash`), SHA-256 cached eval harness
- **Database:** PostgreSQL (Neon serverless in production)
- **Deployment:** Vercel (frontend), Render (backend)

---

## Local Setup

### 1. Backend
```bash
cd backend
npm install
# Create backend/.env with:
#   DATABASE_URL (or DB_USER, DB_PASSWORD, DB_HOST, DB_PORT, DB_NAME)
#   JWT_SECRET
#   GROQ_API_KEY
#   GEMINI_API_KEY (optional fallback)
npm run init-db
node server.js
```

### 2. Frontend
```bash
cd frontend
npm install
# Optional: VITE_API_URL=http://localhost:5001/api
npm run dev
```

### 3. Tests & Eval
```bash
cd backend
npm test      # 10 unit tests for AST validator & DDL parser (node:test)
npm run eval  # 25-scenario cached NL→SQL benchmark
```

---

## API Reference

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | No | Server uptime and health status |
| `POST` | `/api/auth/register` | No | Register user and issue JWT |
| `POST` | `/api/auth/login` | No | Authenticate user and issue JWT |
| `GET` | `/api/schemas` | JWT | List user's saved DDL schemas |
| `POST` | `/api/schemas` | JWT | Save a named DDL schema |
| `POST` | `/api/query` | JWT | Generate, AST-validate, and log SQL query |
| `GET` | `/api/query/history` | JWT | Fetch user's past generated queries |

---

## Key Features in the UI

- **One-Click Demo Schemas:** Load prebuilt `E-Commerce` or `SaaS Billing` DDL schemas and sample prompts directly in the workspace.
- **Formatted & Highlighted SQL Editor:** Multi-line SQL formatting, token syntax highlighting, line-number gutter, and copy button.
- **Explainable AST Validation Panel:** Shows `Syntax valid`, `Read-only safe`, `Schema grounded`, tables referenced, retry count, and latency on every query.
- **Protected Routes:** Redirects unauthenticated users from `/dashboard` and `/history` to `/login`.

---

## Notable Edge Case Caught in Production

While testing the deployed app with an aggregation query (`COALESCE(SUM(o.total_amount), 0) AS total_spent ... ORDER BY total_spent ASC`), the AST validator initially raised a false-positive `Schema mismatch` error on `total_spent` and triggered unnecessary retries because `node-sql-parser`'s `columnList()` reports `ORDER BY` aliases as unqualified columns. Fixed by extracting `SELECT`-clause aliases from `ast.columns` and excluding them from the DDL column-grounding check (covered by unit tests in `backend/tests/sqlValidator.test.js`).
