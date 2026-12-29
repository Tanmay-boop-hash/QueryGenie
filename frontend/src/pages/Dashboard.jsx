import { useState, useEffect, Fragment } from 'react';
import API from '../api';

const DEMO_SCHEMAS = {
  ecommerce: {
    label: 'E-Commerce',
    sampleQuestion: 'Find the top 5 customers by total spending on completed orders.',
    ddl: `CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  country VARCHAR(100),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE orders (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(id),
  status VARCHAR(50),
  total_amount DECIMAL(10, 2) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE products (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  category VARCHAR(100),
  price DECIMAL(10, 2) NOT NULL,
  stock_qty INTEGER NOT NULL
);`,
  },
  saas: {
    label: 'SaaS Billing',
    sampleQuestion: 'Calculate total MRR in cents for each workspace plan with active subscriptions.',
    ddl: `CREATE TABLE workspaces (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  plan VARCHAR(50) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER REFERENCES workspaces(id),
  email VARCHAR(255) UNIQUE NOT NULL,
  role VARCHAR(50) NOT NULL,
  last_login_at TIMESTAMP
);

CREATE TABLE subscriptions (
  id SERIAL PRIMARY KEY,
  workspace_id INTEGER REFERENCES workspaces(id),
  status VARCHAR(50) NOT NULL,
  mrr_cents INTEGER NOT NULL,
  started_at TIMESTAMP NOT NULL
);`,
  },
};

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL', 'CROSS',
  'ON', 'AS', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'DISTINCT', 'GROUP', 'BY', 'HAVING',
  'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET', 'WITH', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'BETWEEN', 'LIKE', 'ILIKE', 'EXISTS', 'UNION', 'ALL', 'CAST', 'TRUE', 'FALSE',
]);

const SQL_FUNCTIONS = new Set([
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COALESCE', 'NULLIF', 'LOWER', 'UPPER',
  'DATE_TRUNC', 'EXTRACT', 'NOW', 'ROUND', 'LENGTH', 'CONCAT', 'ROW_NUMBER', 'RANK',
]);

function formatSQL(sql) {
  if (!sql) return '';
  // If already multi-line, keep as-is with trimmed edges
  if (sql.includes('\n')) return sql.trim();

  let formatted = sql.trim().replace(/\s+/g, ' ');
  const breaks = [
    'LEFT OUTER JOIN',
    'RIGHT OUTER JOIN',
    'FULL OUTER JOIN',
    'LEFT JOIN',
    'RIGHT JOIN',
    'INNER JOIN',
    'CROSS JOIN',
    'GROUP BY',
    'ORDER BY',
    'FROM',
    'JOIN',
    'WHERE',
    'HAVING',
    'LIMIT',
    'OFFSET',
    'UNION',
  ];

  for (const kw of breaks) {
    const regex = new RegExp(`\\s+(${kw})\\b`, 'gi');
    formatted = formatted.replace(regex, `\n$1`);
  }

  formatted = formatted.replace(/\s+(AND|OR)\s+/gi, '\n  $1 ');
  return formatted;
}

function renderHighlightedLine(line, lineKey) {
  // Split preserving single-quoted strings, words, and punctuation/spaces
  const tokens = line.split(/('[^']*'|\b[A-Za-z_][A-Za-z0-9_]*\b)/g);

  return tokens.map((tok, i) => {
    if (!tok) return null;

    if (tok.startsWith("'") && tok.endsWith("'")) {
      return (
        <span key={`${lineKey}-${i}`} className="text-[#FBBF24]">
          {tok}
        </span>
      );
    }

    const upper = tok.toUpperCase();
    const nextToken = tokens[i + 1] || '';

    if (SQL_FUNCTIONS.has(upper) && /^\s*\(/.test(nextToken)) {
      return (
        <span key={`${lineKey}-${i}`} className="text-[#38BDF8]">
          {tok}
        </span>
      );
    }

    if (SQL_KEYWORDS.has(upper)) {
      return (
        <span key={`${lineKey}-${i}`} className="font-medium text-[#34D399]">
          {tok}
        </span>
      );
    }

    return (
      <Fragment key={`${lineKey}-${i}`}>
        <span className="text-[#F1F5F9]">{tok}</span>
      </Fragment>
    );
  });
}

function Badge({ ok, label }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
        ok
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
          : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-400' : 'bg-rose-400'}`} />
      {label}
    </span>
  );
}

export default function Dashboard() {
  const [userText, setUserText] = useState('');
  const [schemaContext, setSchemaContext] = useState('');
  const [savedSchemas, setSavedSchemas] = useState([]);
  const [selectedSchemaId, setSelectedSchemaId] = useState('');

  const [newSchemaName, setNewSchemaName] = useState('');
  const [showSaveForm, setShowSaveForm] = useState(false);

  const [generatedSql, setGeneratedSql] = useState('');
  const [explanation, setExplanation] = useState('');
  const [validation, setValidation] = useState(null);
  const [providerInfo, setProviderInfo] = useState(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const fetchSchemas = async () => {
    try {
      const res = await API.get('/schemas');
      setSavedSchemas(res.data.schemas || []);
    } catch {
      // Silently ignore if no schemas yet
    }
  };

  useEffect(() => {
    let cancelled = false;
    API.get('/schemas')
      .then((res) => {
        if (!cancelled) setSavedSchemas(res.data.schemas || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLoadDemo = (key) => {
    const demo = DEMO_SCHEMAS[key];
    setSelectedSchemaId('');
    setSchemaContext(demo.ddl);
    setUserText(demo.sampleQuestion);
    setError('');
  };

  const handleSelectSavedSchema = (id) => {
    setSelectedSchemaId(id);
    if (!id) return;
    const found = savedSchemas.find((s) => String(s.id) === String(id));
    if (found) {
      setSchemaContext(found.schema_text);
    }
  };

  const handleSaveSchema = async (e) => {
    e.preventDefault();
    if (!newSchemaName.trim() || !schemaContext.trim()) return;
    try {
      const res = await API.post('/schemas', {
        name: newSchemaName.trim(),
        schema_text: schemaContext,
      });
      await fetchSchemas();
      setSelectedSchemaId(String(res.data.schema.id));
      setNewSchemaName('');
      setShowSaveForm(false);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save schema');
    }
  };

  const handleGenerate = async (e) => {
    if (e) e.preventDefault();
    if (!userText.trim()) return;

    setLoading(true);
    setError('');
    setCopied(false);

    try {
      const res = await API.post('/query', {
        user_text: userText,
        schema_id: selectedSchemaId || undefined,
        schema_context: schemaContext,
      });
      setGeneratedSql(res.data.sql || '');
      setExplanation(res.data.explanation || '');
      setValidation(res.data.validation || null);
      setProviderInfo({
        provider: res.data.provider,
        model: res.data.model,
      });
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to generate SQL');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(formatSQL(generatedSql));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      handleGenerate();
    }
  };

  const formattedLines = formatSQL(generatedSql).split('\n');

  return (
    <div className="mx-auto w-[92%] max-w-[1440px] px-2 py-7 sm:px-4">
      {/* Header Row */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-bold tracking-tight text-[#E2E8F0]">
            SQL Workspace
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Every query is AST-parsed, read-only checked, and grounded against your schema.
          </p>
        </div>

        {/* Try Demo Schema Buttons */}
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-medium text-slate-500">Try demo:</span>
          {Object.entries(DEMO_SCHEMAS).map(([key, demo]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleLoadDemo(key)}
              className="rounded-lg border border-[#242F42] bg-[#151C28] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
            >
              {demo.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split-Pane Workspace */}
      <div className="grid min-h-[calc(100vh-140px)] grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Pane: Schema + Prompt */}
        <div className="flex flex-col gap-5 lg:col-span-5">
          {/* Schema Card */}
          <div className="flex flex-1 flex-col rounded-[12px] border border-[#242F42] bg-[#151C28] p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-medium text-[#E2E8F0]">
                Database Schema (DDL)
              </label>
              <div className="flex items-center gap-2">
                {savedSchemas.length > 0 && (
                  <select
                    value={selectedSchemaId}
                    onChange={(e) => handleSelectSavedSchema(e.target.value)}
                    className="rounded-md border border-[#1E293B] bg-[#0D121B] px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Custom schema</option>
                    {savedSchemas.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setShowSaveForm(!showSaveForm)}
                  className="rounded-md border border-[#242F42] bg-[#0D121B] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
                >
                  {showSaveForm ? 'Cancel' : 'Save'}
                </button>
              </div>
            </div>

            {showSaveForm && (
              <form onSubmit={handleSaveSchema} className="mb-3 flex gap-2">
                <input
                  type="text"
                  required
                  placeholder="Schema name (e.g. prod_orders)"
                  value={newSchemaName}
                  onChange={(e) => setNewSchemaName(e.target.value)}
                  className="flex-1 rounded-lg border border-[#1E293B] bg-[#0D121B] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-white"
                >
                  Store
                </button>
              </form>
            )}

            <textarea
              placeholder="CREATE TABLE users (&#10;  id SERIAL PRIMARY KEY,&#10;  email VARCHAR(255) UNIQUE NOT NULL&#10;);"
              value={schemaContext}
              onChange={(e) => {
                setSchemaContext(e.target.value);
                if (selectedSchemaId) setSelectedSchemaId('');
              }}
              className="min-h-[260px] flex-1 w-full resize-y rounded-lg border border-[#1E293B] bg-[#0D121B] p-4 font-mono text-sm leading-[1.6] text-slate-200 placeholder:text-slate-600 transition-colors focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Prompt Card */}
          <form
            onSubmit={handleGenerate}
            className="rounded-[12px] border border-[#242F42] bg-[#151C28] p-5"
          >
            <label className="mb-3 block text-sm font-medium text-[#E2E8F0]">
              Natural Language Query
            </label>
            <textarea
              rows={4}
              required
              placeholder="Ask a question in plain English..."
              value={userText}
              onChange={(e) => setUserText(e.target.value)}
              onKeyDown={handleKeyDown}
              className="w-full resize-none rounded-lg border border-[#1E293B] bg-[#0D121B] p-4 text-sm leading-[1.6] text-slate-100 placeholder:text-slate-600 transition-colors focus:border-emerald-500 focus:outline-none"
            />

            {error && (
              <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500">⌘ / Ctrl + Enter to run</span>
              <button
                type="submit"
                disabled={loading || !userText.trim()}
                className="h-10 rounded-lg bg-[#10B981] px-5 text-sm font-semibold text-[#042F2E] transition-all hover:bg-emerald-400 hover:shadow-[0_0_20px_rgba(16,185,129,0.28)] disabled:opacity-50 disabled:hover:shadow-none"
              >
                {loading ? 'Generating...' : 'Generate SQL'}
              </button>
            </div>
          </form>
        </div>

        {/* Right Pane: SQL Output + Explainable Validation Panel */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          <div className="flex min-h-[340px] flex-1 flex-col overflow-hidden rounded-[12px] border border-[#242F42] bg-[#151C28]">
            {/* Editor Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242F42] px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-sm font-medium text-[#E2E8F0]">
                  output.sql
                </span>
                {providerInfo?.provider && (
                  <span className="rounded-md border border-[#242F42] bg-[#0D121B] px-2 py-0.5 font-mono text-[11px] text-slate-400">
                    {providerInfo.provider} · {providerInfo.model}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                {validation?.latencyMs != null && (
                  <span className="font-mono text-xs text-slate-500">
                    {validation.latencyMs}ms
                  </span>
                )}
                {validation?.valid && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                    ✓ AST Validated
                  </span>
                )}
                {generatedSql && (
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="rounded-md border border-[#242F42] bg-[#0D121B] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white"
                  >
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                )}
              </div>
            </div>

            {/* SQL Body with Line-Number Gutter & Token Highlighting */}
            <div className="flex-1 overflow-auto bg-[#0D121B] p-4">
              {loading ? (
                <div className="flex h-full min-h-[220px] items-center justify-center text-sm text-slate-500">
                  Running LLM → AST validator loop...
                </div>
              ) : generatedSql ? (
                <div className="flex font-mono text-sm leading-[1.6]">
                  <div
                    aria-hidden="true"
                    className="select-none border-r border-[#1E293B] pr-4 text-right text-slate-600"
                  >
                    {formattedLines.map((_, idx) => (
                      <div key={idx}>{idx + 1}</div>
                    ))}
                  </div>
                  <pre className="flex-1 overflow-x-auto pl-4">
                    <code>
                      {formattedLines.map((line, idx) => (
                        <div key={idx} className="min-h-[1.6em]">
                          {renderHighlightedLine(line, `line-${idx}`)}
                        </div>
                      ))}
                    </code>
                  </pre>
                </div>
              ) : (
                <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
                  <p className="text-sm font-medium text-slate-400">No query generated yet</p>
                  <p className="mt-1.5 text-xs text-slate-600">
                    Click <span className="text-slate-300">Try demo: E-Commerce</span> above to load a schema and test instantly.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Explainable Validation Panel */}
          {validation && (
            <div className="rounded-[12px] border border-[#242F42] bg-[#151C28] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-[#E2E8F0]">
                  AST Validation Report
                </h2>
                {validation.retries > 0 && (
                  <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-mono text-xs text-amber-300">
                    Self-corrected ({validation.retries}× retry)
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Badge ok={validation.syntaxValid} label={validation.syntaxValid ? 'Syntax valid' : 'Syntax error'} />
                <Badge ok={validation.safe} label={validation.safe ? 'Read-only safe' : 'Unsafe blocked'} />
                <Badge ok={validation.grounded} label={validation.grounded ? 'Schema grounded' : 'Schema mismatch'} />
              </div>

              {validation.tablesUsed?.length > 0 && (
                <div className="mt-3.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span>Tables referenced:</span>
                  {validation.tablesUsed.map((t) => (
                    <span
                      key={t}
                      className="rounded border border-[#1E293B] bg-[#0D121B] px-2 py-0.5 font-mono text-xs text-slate-200"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {validation.errors?.length > 0 && (
                <div className="mt-3.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5">
                  <p className="mb-1.5 text-xs font-medium text-rose-300">Validator issues</p>
                  <ul className="list-inside list-disc space-y-1 font-mono text-xs text-rose-200/90">
                    {validation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {validation.warnings?.length > 0 && (
                <div className="mt-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5">
                  <ul className="list-inside list-disc space-y-1 text-xs text-amber-200/90">
                    {validation.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Explanation Card */}
          {explanation && (
            <div className="rounded-[12px] border border-[#242F42] bg-[#151C28] p-5">
              <h2 className="mb-2 text-sm font-medium text-[#E2E8F0]">
                Explanation
              </h2>
              <p className="text-sm leading-[1.6] text-slate-300">{explanation}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
