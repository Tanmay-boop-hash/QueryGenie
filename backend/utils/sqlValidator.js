import pkg from 'node-sql-parser';

const { Parser } = pkg;
const parser = new Parser();

const PG_OPT = { database: 'PostgreSQL' };

/**
 * Extract table -> Set(column) mappings from a PostgreSQL DDL schema string.
 * Supports CREATE TABLE [IF NOT EXISTS] [schema.]table_name ( ... );
 */
export function parseSchemaDDL(schemaText) {
  const schema = new Map();
  if (!schemaText || typeof schemaText !== 'string') return schema;

  // Strip SQL single-line (--) and block (/* */) comments
  const cleaned = schemaText
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  const tableRegex =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:["`\w]+\.)?["`]?(\w+)["`]?\s*\(([\s\S]*?)\)\s*;/gi;

  const constraintKeywords = new Set([
    'PRIMARY',
    'FOREIGN',
    'UNIQUE',
    'CHECK',
    'CONSTRAINT',
    'EXCLUDE',
  ]);

  let match;
  while ((match = tableRegex.exec(cleaned)) !== null) {
    const tableName = match[1].toLowerCase();
    const body = match[2];
    const columns = schema.get(tableName) || new Set();

    // Split top-level comma-separated definitions (respecting parentheses like DECIMAL(10,2))
    const defs = [];
    let depth = 0;
    let current = '';
    for (const ch of body) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);

      if (ch === ',' && depth === 0) {
        defs.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) defs.push(current.trim());

    for (const def of defs) {
      if (!def) continue;
      const firstTokenMatch = def.match(/^["`]?(\w+)["`]?/);
      if (!firstTokenMatch) continue;
      const colName = firstTokenMatch[1];
      if (constraintKeywords.has(colName.toUpperCase())) continue;
      columns.add(colName.toLowerCase());
    }

    if (columns.size > 0) {
      schema.set(tableName, columns);
    }
  }

  return schema;
}

/**
 * Validate a generated SQL query using AST parsing (node-sql-parser).
 * Checks:
 *  1. Syntax validity (PostgreSQL AST parse)
 *  2. Safety (single statement, read-only SELECT only)
 *  3. Schema grounding (tables & columns exist in provided DDL schema)
 */
export function validateSQL(sql, schemaText = '') {
  const errors = [];
  const warnings = [];
  const tablesUsed = [];
  const columnsUsed = [];

  if (!sql || typeof sql !== 'string' || !sql.trim()) {
    return {
      valid: false,
      syntaxValid: false,
      safe: false,
      grounded: false,
      statementType: null,
      tablesUsed,
      columnsUsed,
      errors: ['Empty SQL query returned.'],
      warnings,
    };
  }

  // Strip trailing semicolon for consistent parsing
  const normalizedSql = sql.trim();

  // 1. AST Syntax Parse
  let ast;
  try {
    ast = parser.astify(normalizedSql, PG_OPT);
  } catch (err) {
    return {
      valid: false,
      syntaxValid: false,
      safe: false,
      grounded: false,
      statementType: null,
      tablesUsed,
      columnsUsed,
      errors: [`SQL syntax error: ${err.message}`],
      warnings,
    };
  }

  // 2. Safety Gate: must be a single SELECT statement (blocks DROP/DELETE/UPDATE/INSERT/ALTER/multi-statement)
  const astArray = Array.isArray(ast) ? ast : [ast];
  if (astArray.length !== 1) {
    errors.push(
      `Multi-statement SQL is not allowed (detected ${astArray.length} statements). Return a single SELECT query.`
    );
    return {
      valid: false,
      syntaxValid: true,
      safe: false,
      grounded: false,
      statementType: 'multi',
      tablesUsed,
      columnsUsed,
      errors,
      warnings,
    };
  }

  const singleAst = astArray[0];
  const statementType = (singleAst?.type || 'unknown').toLowerCase();
  const safe = statementType === 'select';

  if (!safe) {
    errors.push(
      `Unsafe SQL statement type '${statementType.toUpperCase()}' blocked. Only read-only SELECT queries are permitted.`
    );
  }

  // 3. Extract referenced tables & columns from AST
  let rawTables = [];
  let rawColumns = [];
  try {
    rawTables = parser.tableList(normalizedSql, PG_OPT) || [];
    rawColumns = parser.columnList(normalizedSql, PG_OPT) || [];
  } catch {
    warnings.push('Could not extract full table/column metadata from AST.');
  }

  // Format from node-sql-parser: "select::null::users"
  const parsedTables = new Set();
  for (const entry of rawTables) {
    const parts = entry.split('::');
    const tableName = (parts[parts.length - 1] || '').toLowerCase();
    if (tableName && tableName !== 'null') {
      parsedTables.add(tableName);
    }
  }
  tablesUsed.push(...parsedTables);

  // Format from node-sql-parser: "select::users::email" or "select::null::count"
  const qualifiedCols = [];
  const unqualifiedCols = new Set();
  for (const entry of rawColumns) {
    const parts = entry.split('::');
    const tbl = (parts[1] || '').toLowerCase();
    const col = (parts[2] || '').toLowerCase();
    if (!col || col === '*' || col === 'null') continue;
    columnsUsed.push(tbl && tbl !== 'null' ? `${tbl}.${col}` : col);
    if (tbl && tbl !== 'null') {
      qualifiedCols.push({ table: tbl, column: col });
    } else {
      unqualifiedCols.add(col);
    }
  }

  // Collect SELECT-clause column aliases (e.g. "AS total_spent") so ORDER BY / HAVING
  // references to them are not flagged as unknown schema columns.
  const selectAliases = new Set();
  if (Array.isArray(singleAst?.columns)) {
    for (const colExpr of singleAst.columns) {
      if (typeof colExpr?.as === 'string' && colExpr.as.trim()) {
        selectAliases.add(colExpr.as.trim().toLowerCase());
      }
    }
  }

  // 4. Schema Grounding Check (only if DDL schema parses to at least 1 table)
  const schema = parseSchemaDDL(schemaText);
  let grounded = true;

  if (schema.size === 0) {
    if (schemaText && schemaText.trim() && schemaText !== 'No schema provided') {
      warnings.push('Schema text provided, but no CREATE TABLE definitions were detected for grounding check.');
    }
  } else {
    // Check all referenced tables exist in schema
    for (const tbl of parsedTables) {
      if (!schema.has(tbl)) {
        grounded = false;
        errors.push(`Unknown table '${tbl}'. Available tables: ${[...schema.keys()].join(', ')}.`);
      }
    }

    // Collect union of columns across valid referenced tables (for unqualified column check)
    const validTables = [...parsedTables].filter((t) => schema.has(t));
    const availableCols = new Set();
    for (const t of validTables) {
      for (const c of schema.get(t)) availableCols.add(c);
    }

    // Check qualified columns (table.col)
    for (const { table, column } of qualifiedCols) {
      if (schema.has(table) && !schema.get(table).has(column)) {
        grounded = false;
        errors.push(
          `Unknown column '${table}.${column}'. Available columns in '${table}': ${[...schema.get(table)].join(', ')}.`
        );
      }
    }

    // Check unqualified columns when we have valid referenced tables
    if (validTables.length > 0) {
      for (const col of unqualifiedCols) {
        if (!availableCols.has(col) && !selectAliases.has(col)) {
          grounded = false;
          errors.push(
            `Unknown column '${col}' in referenced table(s) [${validTables.join(', ')}].`
          );
        }
      }
    }
  }

  return {
    valid: safe && grounded && errors.length === 0,
    syntaxValid: true,
    safe,
    grounded,
    statementType,
    tablesUsed,
    columnsUsed,
    errors,
    warnings,
  };
}
