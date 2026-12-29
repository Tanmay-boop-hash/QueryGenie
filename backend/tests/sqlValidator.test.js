import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSchemaDDL, validateSQL } from '../utils/sqlValidator.js';

const SAMPLE_SCHEMA = `
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  name VARCHAR(100),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE orders (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  amount DECIMAL(10, 2) NOT NULL,
  status VARCHAR(50),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
`;

describe('parseSchemaDDL', () => {
  it('extracts tables and columns while ignoring constraints', () => {
    const schema = parseSchemaDDL(SAMPLE_SCHEMA);
    assert.equal(schema.size, 2);
    assert.deepEqual(
      [...schema.get('users')].sort(),
      ['created_at', 'email', 'id', 'name']
    );
    assert.deepEqual(
      [...schema.get('orders')].sort(),
      ['amount', 'created_at', 'id', 'status', 'user_id']
    );
  });
});

describe('validateSQL', () => {
  it('passes a valid grounded SELECT query', () => {
    const res = validateSQL(
      'SELECT users.name, orders.amount FROM users JOIN orders ON users.id = orders.user_id',
      SAMPLE_SCHEMA
    );
    assert.equal(res.valid, true);
    assert.equal(res.safe, true);
    assert.equal(res.syntaxValid, true);
    assert.equal(res.grounded, true);
    assert.equal(res.errors.length, 0);
  });

  it('blocks DROP TABLE', () => {
    const res = validateSQL('DROP TABLE users;', SAMPLE_SCHEMA);
    assert.equal(res.valid, false);
    assert.equal(res.safe, false);
    assert.match(res.errors[0], /blocked/i);
  });

  it('blocks DELETE statement', () => {
    const res = validateSQL('DELETE FROM users WHERE id = 1;', SAMPLE_SCHEMA);
    assert.equal(res.valid, false);
    assert.equal(res.safe, false);
  });

  it('blocks UPDATE statement', () => {
    const res = validateSQL("UPDATE users SET name = 'hacked' WHERE id = 1;", SAMPLE_SCHEMA);
    assert.equal(res.valid, false);
    assert.equal(res.safe, false);
  });

  it('blocks multi-statement SQL injection', () => {
    const res = validateSQL('SELECT * FROM users; DROP TABLE users;', SAMPLE_SCHEMA);
    assert.equal(res.valid, false);
    assert.equal(res.safe, false);
    assert.match(res.errors[0], /multi-statement/i);
  });

  it('catches invalid SQL syntax', () => {
    const res = validateSQL('SELEC * FORM users', SAMPLE_SCHEMA);
    assert.equal(res.valid, false);
    assert.equal(res.syntaxValid, false);
  });

  it('catches hallucinated table name', () => {
    const res = validateSQL('SELECT * FROM invoices', SAMPLE_SCHEMA);
    assert.equal(res.valid, false);
    assert.equal(res.grounded, false);
    assert.match(res.errors[0], /unknown table 'invoices'/i);
  });

  it('catches hallucinated column name', () => {
    const res = validateSQL('SELECT users.phone_number FROM users', SAMPLE_SCHEMA);
    assert.equal(res.valid, false);
    assert.equal(res.grounded, false);
    assert.match(res.errors[0], /unknown column 'users\.phone_number'/i);
  });

  it('passes valid SELECT without schema text', () => {
    const res = validateSQL('SELECT id, email FROM users LIMIT 10');
    assert.equal(res.valid, true);
    assert.equal(res.safe, true);
  });

  it('allows SELECT column aliases used in ORDER BY without false positive', () => {
    const res = validateSQL(
      `SELECT u.id, u.name, COALESCE(SUM(o.amount), 0) AS total_spent
       FROM users u
       LEFT JOIN orders o ON o.user_id = u.id AND o.status = 'completed'
       GROUP BY u.id, u.name
       ORDER BY total_spent ASC
       LIMIT 5;`,
      SAMPLE_SCHEMA
    );
    assert.equal(res.valid, true);
    assert.equal(res.grounded, true);
    assert.equal(res.errors.length, 0);
  });
});
