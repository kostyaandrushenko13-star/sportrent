let pool;
function getPool() {
  if (!pool) {
    const { Pool, types } = require('pg');
    types.setTypeParser(1700, Number); // numeric -> number
    pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/sportrent' });
  }
  return pool;
}
const query = async (sql, params) => (await getPool().query(sql, params)).rows;
const one = async (sql, params) => (await query(sql, params))[0];

// Выполняет функцию внутри транзакции БД
async function tx(work) {
  const client = await getPool().connect();
  const q = async (sql, params) => (await client.query(sql, params)).rows;
  try {
    await client.query('BEGIN');
    const result = await work(q);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
module.exports = { query, one, tx };
