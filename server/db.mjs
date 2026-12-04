import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

export const BRAYAN_SESSION_EXPIRES_AT_MS = 253402300799999;
const MIGRATIONS = [
  {
    id: '001_shared_brayan_history',
    file: resolve(dirname(fileURLToPath(import.meta.url)), 'migrations/001_shared_brayan_history.sql'),
  },
  {
    id: '002_persistent_brayan_sessions',
    up: async (db) => {
      await db.execute(
        'UPDATE cineflix_profile_sessions SET expires_at_ms = ? WHERE expires_at_ms > ? AND expires_at_ms < ?',
        [BRAYAN_SESSION_EXPIRES_AT_MS, Date.now(), BRAYAN_SESSION_EXPIRES_AT_MS],
      );
    },
  },
];
let pool;
let schemaReady = false;
let schemaInitialization;

function buildPool() {
  const dsn = process.env.DATABASE_URL;
  if (!dsn) throw new Error('Managed database is not configured.');

  const url = new URL(dsn);
  if (!['mysql:', 'mariadb:'].includes(url.protocol)) {
    throw new Error('The configured database URL is not MySQL-compatible.');
  }

  const tlsMode = (
    url.searchParams.get('ssl-mode') ??
    url.searchParams.get('sslmode') ??
    url.searchParams.get('ssl') ??
    url.searchParams.get('tls') ??
    ''
  ).trim().toLowerCase();
  const sslDisabled = /^(0|false|no|off|none|disabled)$/.test(tlsMode);
  const sslRequired = tlsMode.length > 0 && !sslDisabled;

  return mysql.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
    enableKeepAlive: true,
    ...(sslRequired ? { ssl: { rejectUnauthorized: true } } : {}),
  });
}

export function getPool() {
  if (!pool) pool = buildPool();
  return pool;
}

export function initializeDatabase() {
  if (schemaReady) return Promise.resolve(true);
  if (!schemaInitialization) {
    schemaInitialization = (async () => {
      const db = getPool();
      await db.query(`
        CREATE TABLE IF NOT EXISTS cineflix_schema_migrations (
          migration_id VARCHAR(128) NOT NULL PRIMARY KEY,
          applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      for (const migration of MIGRATIONS) {
        const [applied] = await db.execute(
          'SELECT migration_id FROM cineflix_schema_migrations WHERE migration_id = ?',
          [migration.id],
        );

        if (!Array.isArray(applied) || applied.length === 0) {
          if (migration.file) {
            const sql = await readFile(migration.file, 'utf8');
            for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
              await db.query(statement);
            }
          } else {
            await migration.up(db);
          }
          await db.execute(
            'INSERT IGNORE INTO cineflix_schema_migrations (migration_id) VALUES (?)',
            [migration.id],
          );
        }
      }

      await db.query('SELECT 1');
      schemaReady = true;
      return true;
    })().catch((error) => {
      schemaInitialization = undefined;
      throw error;
    });
  }
  return schemaInitialization;
}

export async function closePool() {
  if (!pool) return;
  const activePool = pool;
  pool = undefined;
  schemaReady = false;
  schemaInitialization = undefined;
  await activePool.end();
}
