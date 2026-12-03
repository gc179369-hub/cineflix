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

function createMockPool() {
  console.warn('[AI Studio] Database not configured or unreachable — using in-memory mock');
  const sessions = new Map();
  const history = new Map();

  const runQuery = async (sql, params = []) => {
    const normalized = String(sql).trim().replace(/\s+/g, ' ').toUpperCase();

    if (normalized.startsWith('SELECT 1')) {
      return [[{ '1': 1 }], []];
    }

    if (normalized.startsWith('SHOW COLUMNS FROM CINEFLIX_BRAYAN_HISTORY')) {
      return [[
        { Field: 'id' },
        { Field: 'media_type' },
        { Field: 'last_watched_ms' },
      ], []];
    }

    if (normalized.startsWith('SELECT EXPIRES_AT_MS FROM CINEFLIX_PROFILE_SESSIONS')) {
      const [tokenHash, profileId, nowMs] = params;
      const entry = sessions.get(tokenHash);
      if (entry && entry.profile_id === profileId && entry.expires_at_ms > Number(nowMs)) {
        return [[{ expires_at_ms: String(entry.expires_at_ms) }], []];
      }
      return [[], []];
    }

    if (normalized.startsWith('INSERT INTO CINEFLIX_PROFILE_SESSIONS')) {
      const [tokenHash, profileId, expiresAtMs] = params;
      sessions.set(tokenHash, { profile_id: profileId, expires_at_ms: Number(expiresAtMs) });
      return [{ affectedRows: 1 }, []];
    }

    if (normalized.startsWith('UPDATE CINEFLIX_PROFILE_SESSIONS')) {
      const [newExpires, tokenHash, profileId, nowMs] = params;
      const entry = sessions.get(tokenHash);
      if (entry && entry.profile_id === profileId && entry.expires_at_ms > Number(nowMs)) {
        entry.expires_at_ms = Number(newExpires);
      }
      return [{ affectedRows: 1 }, []];
    }

    if (normalized.startsWith('DELETE FROM CINEFLIX_PROFILE_SESSIONS')) {
      if (params.length === 1) {
        const nowMs = Number(params[0]);
        for (const [key, entry] of sessions.entries()) {
          if (entry.expires_at_ms <= nowMs) sessions.delete(key);
        }
      } else if (params.length >= 2) {
        const [tokenHash, profileId] = params;
        const entry = sessions.get(tokenHash);
        if (entry && entry.profile_id === profileId) sessions.delete(tokenHash);
      }
      return [{ affectedRows: 1 }, []];
    }

    if (normalized.includes('FROM CINEFLIX_BRAYAN_HISTORY') && normalized.startsWith('SELECT')) {
      const rows = Array.from(history.values()).sort(
        (a, b) => Number(b.last_watched_ms) - Number(a.last_watched_ms),
      );
      return [rows, []];
    }

    if (normalized.startsWith('INSERT INTO CINEFLIX_BRAYAN_HISTORY')) {
      const [
        id, tmdbId, mediaType, title, posterPath, backdropPath,
        seasonNumber, episodeNumber, episodeTitle, progress, duration, percentage, lastWatched,
      ] = params;
      const existing = history.get(id);
      const nextLastWatched = Number(lastWatched);
      if (!existing || nextLastWatched > Number(existing.last_watched_ms)) {
        history.set(id, {
          id,
          tmdb_id: tmdbId,
          media_type: mediaType,
          title,
          poster_path: posterPath,
          backdrop_path: backdropPath,
          season_number: seasonNumber,
          episode_number: episodeNumber,
          episode_title: episodeTitle,
          progress_seconds: progress,
          duration_seconds: duration,
          percentage,
          last_watched_ms: Math.max(nextLastWatched, existing ? Number(existing.last_watched_ms) : 0),
        });
      }
      return [{ affectedRows: 1 }, []];
    }

    if (normalized.startsWith('DELETE FROM CINEFLIX_BRAYAN_HISTORY')) {
      if (params.length >= 1) {
        history.delete(params[0]);
      } else {
        history.clear();
      }
      return [{ affectedRows: 1 }, []];
    }

    return [[], []];
  };

  return {
    isMock: true,
    query: runQuery,
    execute: runQuery,
    end: async () => {},
  };
}

function buildPool() {
  const dsn = process.env.DATABASE_URL;
  if (!dsn) return createMockPool();

  try {
    const url = new URL(dsn);
    if (!['mysql:', 'mariadb:'].includes(url.protocol)) {
      console.warn('[AI Studio] Configured DATABASE_URL is not MySQL-compatible — using in-memory mock');
      return createMockPool();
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
  } catch {
    return createMockPool();
  }
}

export function getPool() {
  if (!pool) pool = buildPool();
  return pool;
}

export function initializeDatabase() {
  if (schemaReady) return Promise.resolve(true);
  if (!schemaInitialization) {
    schemaInitialization = (async () => {
      let db = getPool();
      if (db.isMock) {
        schemaReady = true;
        return true;
      }

      try {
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
      } catch (err) {
        console.warn('[AI Studio] Database connection failed — falling back to in-memory mock:', err?.message || err);
        await db.end().catch(() => undefined);
        pool = createMockPool();
      }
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
