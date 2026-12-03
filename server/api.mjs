import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BRAYAN_SESSION_EXPIRES_AT_MS, getPool, initializeDatabase } from './db.mjs';
import { handleMediaProxy } from './mediaProxy.mjs';

const PROFILE_ID = 'brayan-mods';
const COOKIE_NAME = 'cineflix_brayan_session';
const SESSION_COOKIE_MAX_AGE_SECONDS = 50 * 365 * 24 * 60 * 60;
const MAX_BODY_BYTES = 24 * 1024;
const MAX_FAILED_ATTEMPTS = 8;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const failedAttempts = new Map();
let historyColumnMapPromise;

function getHistoryColumnMap(db) {
  if (!historyColumnMapPromise) {
    historyColumnMapPromise = (async () => {
      const [columns] = await db.query('SHOW COLUMNS FROM cineflix_brayan_history');
      const names = new Set(columns.map((column) => column.Field));
      const choose = (currentName, existingName) => {
        if (names.has(currentName)) return currentName;
        if (names.has(existingName)) return existingName;
        throw new Error('Unsupported shared history schema.');
      };
      return {
        id: choose('id', 'item_id'),
        mediaType: choose('media_type', 'content_type'),
        lastWatched: choose('last_watched_ms', 'last_watched'),
      };
    })().catch((error) => {
      historyColumnMapPromise = undefined;
      throw error;
    });
  }
  return historyColumnMapPromise;
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Cookie',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

const KAIROU_BASE = 'https://www.kairou.space';
const KAIROU_SESSION_TTL_MS = 7 * 60 * 60 * 1000;
let cachedKairouSession = { cookie: '', expiresAt: 0 };
let kairouSessionPromise = null;

function extractCookieHeader(response) {
  const setCookies = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie()
    : [response.headers.get('set-cookie')].filter(Boolean);
  const pairs = setCookies
    .map((entry) => String(entry).split(';')[0].trim())
    .filter((pair) => pair.includes('='));
  return pairs.join('; ');
}

async function getKairouSessionCookie(forceRefresh = false) {
  if (!forceRefresh && cachedKairouSession.cookie && Date.now() < cachedKairouSession.expiresAt) {
    return cachedKairouSession.cookie;
  }
  if (forceRefresh) {
    cachedKairouSession = { cookie: '', expiresAt: 0 };
  }
  if (!kairouSessionPromise) {
    kairouSessionPromise = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      try {
        const response = await fetch(`${KAIROU_BASE}/api/playback/session`, {
          method: 'POST',
          headers: {
            'X-Kairou-Playback': '1',
            Origin: KAIROU_BASE,
            Referer: `${KAIROU_BASE}/`,
            Accept: '*/*',
          },
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) return '';
        const cookie = extractCookieHeader(response);
        if (cookie) {
          cachedKairouSession = {
            cookie,
            expiresAt: Date.now() + KAIROU_SESSION_TTL_MS,
          };
        }
        return cookie;
      } catch {
        return '';
      } finally {
        clearTimeout(timer);
        kairouSessionPromise = null;
      }
    })();
  }
  return kairouSessionPromise;
}

async function handleStreamExtract(req, res, pathname) {
  if (pathname !== '/api/stream-extract') return false;
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Método não permitido.' }, { Allow: 'GET' });
    return true;
  }

  const query = new URL(req.url || '/', 'http://cineflix.local').searchParams;
  const type = query.get('type');
  const tmdbId = Number(query.get('tmdbId'));
  const season = Number(query.get('season') || '1');
  const episode = Number(query.get('episode') || '1');
  const imdbId = query.get('imdbId');
  if (!['movie', 'series'].includes(type)
    || !Number.isSafeInteger(tmdbId) || tmdbId < 1
    || !Number.isInteger(season) || season < 0 || season > 999
    || !Number.isInteger(episode) || episode < 1 || episode > 9999
    || (imdbId && !/^tt\d{1,12}$/i.test(imdbId))) {
    sendJson(res, 400, { error: 'Parâmetros de mídia inválidos.' });
    return true;
  }

  const upstreamQuery = new URLSearchParams({
    type,
    season: String(season),
    episode: String(episode),
    tmdbId: String(tmdbId),
    _cb: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  });
  if (imdbId) upstreamQuery.set('imdbId', imdbId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const requestExtract = async (cookie) => fetch(`${KAIROU_BASE}/api/extract?${upstreamQuery}`, {
      headers: {
        Accept: 'application/json',
        Origin: KAIROU_BASE,
        Referer: `${KAIROU_BASE}/`,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      cache: 'no-store',
      signal: controller.signal,
    });

    let cookie = await getKairouSessionCookie(false);
    let response = await requestExtract(cookie);
    if (response.status === 403) {
      await response.body?.cancel().catch(() => undefined);
      cookie = await getKairouSessionCookie(true);
      if (cookie) {
        response = await requestExtract(cookie);
      }
    }

    if (!response.ok) {
      sendJson(res, 502, { error: 'O serviço de fontes está temporariamente indisponível.' });
      return true;
    }
    const data = await response.json();
    const sources = Array.isArray(data?.sources)
      ? data.sources
      : Array.isArray(data?.streams) ? data.streams : null;
    if (!sources) {
      sendJson(res, 502, { error: 'Resposta inválida do serviço de fontes.' });
      return true;
    }
    sendJson(res, 200, { sources });
    return true;
  } catch {
    sendJson(res, 502, { error: 'Não foi possível consultar o serviço de fontes.' });
    return true;
  } finally {
    clearTimeout(timer);
  }
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const segment of header.split(';')) {
    const separator = segment.indexOf('=');
    if (separator < 0) continue;
    if (segment.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(segment.slice(separator + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}

function cookiePolicy(req) {
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const contextUrl = typeof origin === 'string' ? origin : referer;
  let localPlainHttp = false;
  if (typeof contextUrl === 'string') {
    try {
      const parsed = new URL(contextUrl);
      localPlainHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    } catch {
      localPlainHttp = false;
    }
  }
  return localPlainHttp ? 'SameSite=Lax' : 'SameSite=None; Secure; Partitioned';
}

function profileCookie(req, token, maxAge = SESSION_COOKIE_MAX_AGE_SECONDS) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; ${cookiePolicy(req)}`;
}

function tokenHash(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function getAttemptStatus(req) {
  const key = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry || now >= entry.resetAt) {
    failedAttempts.set(key, { count: 0, resetAt: now + ATTEMPT_WINDOW_MS });
    return { key, blocked: false };
  }
  return { key, blocked: entry.count >= MAX_FAILED_ATTEMPTS };
}

function registerFailedAttempt(key) {
  const current = failedAttempts.get(key);
  if (!current || Date.now() >= current.resetAt) {
    failedAttempts.set(key, { count: 1, resetAt: Date.now() + ATTEMPT_WINDOW_MS });
    return;
  }
  current.count += 1;
}

async function readJson(req) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    const error = new Error('Envie os dados em formato JSON.');
    error.status = 415;
    throw error;
  }

  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const error = new Error('A solicitação excede o limite permitido.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid body.');
    return value;
  } catch {
    const error = new Error('Corpo JSON inválido.');
    error.status = 400;
    throw error;
  }
}

function sanitizeOptionalPath(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 512) return undefined;
  return value;
}

function validateHistory(input) {
  if (!input || typeof input !== 'object') return null;
  const tmdbId = Number(input.tmdbId);
  const mediaType = input.type;
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const posterPath = sanitizeOptionalPath(input.posterPath);
  const backdropPath = sanitizeOptionalPath(input.backdropPath);
  const progress = Number(input.progress);
  const duration = Number(input.duration);
  const requestedLastWatched = Number(input.lastWatched);
  const seasonNumber = input.seasonNumber == null ? null : Number(input.seasonNumber);
  const episodeNumber = input.episodeNumber == null ? null : Number(input.episodeNumber);
  const episodeTitle = input.episodeTitle == null ? null : String(input.episodeTitle).trim();

  if (!Number.isSafeInteger(tmdbId) || tmdbId < 1 || !['movie', 'tv'].includes(mediaType)) return null;
  if (!title || title.length > 255) return null;
  if (posterPath === undefined || backdropPath === undefined) return null;
  if (!Number.isFinite(progress) || !Number.isFinite(duration) || progress < 0 || duration < 0) return null;
  if (progress > 86_400 || duration > 86_400) return null;
  if (mediaType === 'tv') {
    if ((seasonNumber === null) !== (episodeNumber === null)) return null;
    if (seasonNumber !== null && (!Number.isInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 999)) return null;
    if (episodeNumber !== null && (!Number.isInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 9999)) return null;
  }
  if (mediaType === 'movie' && (seasonNumber !== null || episodeNumber !== null)) return null;
  if (episodeTitle !== null && episodeTitle.length > 255) return null;

  const safeProgress = Math.floor(progress);
  const safeDuration = Math.floor(duration);
  const now = Date.now();
  const lastWatched = Number.isSafeInteger(requestedLastWatched) && requestedLastWatched > 0 && requestedLastWatched <= now + 5 * 60 * 1000
    ? requestedLastWatched
    : now;
  const percentage = safeDuration > 0 ? Math.min(100, (safeProgress / safeDuration) * 100) : 0;
  const id = mediaType === 'tv' && seasonNumber !== null && episodeNumber !== null
    ? `tv_${tmdbId}_s${seasonNumber}_e${episodeNumber}`
    : `${mediaType}_${tmdbId}`;

  return {
    id,
    tmdbId,
    mediaType,
    title,
    posterPath,
    backdropPath,
    seasonNumber,
    episodeNumber,
    episodeTitle,
    progress: safeProgress,
    duration: safeDuration,
    percentage,
    lastWatched,
  };
}

function toHistoryItem(row) {
  return {
    id: row.id,
    tmdbId: Number(row.tmdb_id),
    type: row.media_type,
    title: row.title,
    posterPath: row.poster_path,
    backdropPath: row.backdrop_path,
    seasonNumber: row.season_number == null ? undefined : Number(row.season_number),
    episodeNumber: row.episode_number == null ? undefined : Number(row.episode_number),
    episodeTitle: row.episode_title ?? undefined,
    progress: Number(row.progress_seconds),
    duration: Number(row.duration_seconds),
    lastWatched: Number(row.last_watched_ms),
    percentage: Number(row.percentage),
  };
}

async function isAuthenticated(req) {
  const token = readCookie(req, COOKIE_NAME);
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const hash = tokenHash(token);
  const db = getPool();
  const [rows] = await db.execute(
    'SELECT expires_at_ms FROM cineflix_profile_sessions WHERE token_hash = ? AND profile_id = ? AND expires_at_ms > ? LIMIT 1',
    [hash, PROFILE_ID, Date.now()],
  );
  if (!Array.isArray(rows) || rows.length !== 1) return null;
  const expiresAtMs = Number(rows[0].expires_at_ms);
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= Date.now()) return null;

  if (expiresAtMs < BRAYAN_SESSION_EXPIRES_AT_MS) {
    await db.execute(
      'UPDATE cineflix_profile_sessions SET expires_at_ms = ? WHERE token_hash = ? AND profile_id = ? AND expires_at_ms > ?',
      [BRAYAN_SESSION_EXPIRES_AT_MS, hash, PROFILE_ID, Date.now()],
    );
  }
  return token;
}

async function unlockProfile(req, res) {
  const rate = getAttemptStatus(req);
  if (rate.blocked) return sendJson(res, 429, { error: 'Muitas tentativas. Aguarde antes de tentar novamente.' });

  const configuredPin = process.env.BRAYAN_PROFILE_PIN;
  if (!configuredPin || !/^\d{4}$/.test(configuredPin)) {
    return sendJson(res, 503, { error: 'O acesso a este perfil está temporariamente indisponível.' });
  }

  const body = await readJson(req);
  const pin = typeof body.pin === 'string' ? body.pin : '';
  const expected = Buffer.from(configuredPin, 'utf8');
  const provided = Buffer.from(pin, 'utf8');
  const matches = /^\d{4}$/.test(pin) && expected.length === provided.length && timingSafeEqual(expected, provided);
  if (!matches) {
    registerFailedAttempt(rate.key);
    return sendJson(res, 401, { error: 'PIN incorreto. Tente novamente.' });
  }

  failedAttempts.delete(rate.key);
  const db = getPool();
  const token = randomBytes(32).toString('base64url');
  await db.execute('DELETE FROM cineflix_profile_sessions WHERE expires_at_ms <= ?', [Date.now()]);
  await db.execute(
    'INSERT INTO cineflix_profile_sessions (token_hash, profile_id, expires_at_ms) VALUES (?, ?, ?)',
    [tokenHash(token), PROFILE_ID, BRAYAN_SESSION_EXPIRES_AT_MS],
  );
  return sendJson(res, 200, { ok: true, profile: PROFILE_ID }, {
    'Set-Cookie': profileCookie(req, token),
  });
}

async function logout(req, res) {
  const token = readCookie(req, COOKIE_NAME);
  if (/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    await getPool().execute('DELETE FROM cineflix_profile_sessions WHERE token_hash = ? AND profile_id = ?', [tokenHash(token), PROFILE_ID]);
  }
  return sendJson(res, 200, { ok: true }, { 'Set-Cookie': profileCookie(req, '', 0) });
}

export async function handleApi(req, res) {
  const pathname = new URL(req.url || '/', 'http://cineflix.local').pathname;
  try {
    if (await handleMediaProxy(req, res, pathname)) return;
    if (await handleStreamExtract(req, res, pathname)) return;

    if (pathname === '/api/health' && req.method === 'GET') {
      await initializeDatabase();
      await getPool().query('SELECT 1');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith(`/api/profiles/${PROFILE_ID}/`)) {
      await initializeDatabase();
    }

    if (pathname === `/api/profiles/${PROFILE_ID}/unlock` && req.method === 'POST') {
      return await unlockProfile(req, res);
    }
    if (pathname === `/api/profiles/${PROFILE_ID}/logout` && req.method === 'POST') {
      return await logout(req, res);
    }
    if (!pathname.startsWith(`/api/profiles/${PROFILE_ID}/history`)) {
      return sendJson(res, 404, { error: 'Endpoint não encontrado.' });
    }

    const sessionToken = await isAuthenticated(req);
    if (!sessionToken) {
      return sendJson(res, 401, { error: 'A sessão deste perfil expirou. Selecione-o novamente e informe o PIN.' });
    }
    res.setHeader('Set-Cookie', profileCookie(req, sessionToken));

    const db = getPool();
    const historyPath = `/api/profiles/${PROFILE_ID}/history`;
    if (pathname === historyPath && req.method === 'GET') {
      const columns = await getHistoryColumnMap(db);
      const [rows] = await db.execute(
        `SELECT ${columns.id} AS id, tmdb_id, ${columns.mediaType} AS media_type, title, poster_path, backdrop_path,
                season_number, episode_number, episode_title, progress_seconds,
                duration_seconds, percentage, ${columns.lastWatched} AS last_watched_ms
         FROM cineflix_brayan_history ORDER BY ${columns.lastWatched} DESC`,
      );
      return sendJson(res, 200, { history: rows.map(toHistoryItem), serverTime: Date.now() });
    }

    if (pathname === historyPath && req.method === 'DELETE') {
      await db.execute('DELETE FROM cineflix_brayan_history');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === historyPath && req.method === 'PUT') {
      const body = await readJson(req);
      const item = validateHistory(body);
      if (!item) return sendJson(res, 400, { error: 'Dados de progresso inválidos.' });
      const columns = await getHistoryColumnMap(db);
      const incomingIsNewer = `VALUES(${columns.lastWatched}) > ${columns.lastWatched}`;
      await db.execute(
        `INSERT INTO cineflix_brayan_history
          (${columns.id}, tmdb_id, ${columns.mediaType}, title, poster_path, backdrop_path, season_number,
           episode_number, episode_title, progress_seconds, duration_seconds, percentage, ${columns.lastWatched})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           title = IF(${incomingIsNewer}, VALUES(title), title),
           poster_path = IF(${incomingIsNewer}, VALUES(poster_path), poster_path),
           backdrop_path = IF(${incomingIsNewer}, VALUES(backdrop_path), backdrop_path),
           season_number = IF(${incomingIsNewer}, VALUES(season_number), season_number),
           episode_number = IF(${incomingIsNewer}, VALUES(episode_number), episode_number),
           episode_title = IF(${incomingIsNewer}, VALUES(episode_title), episode_title),
           progress_seconds = IF(${incomingIsNewer}, VALUES(progress_seconds), progress_seconds),
           duration_seconds = IF(${incomingIsNewer}, VALUES(duration_seconds), duration_seconds),
           percentage = IF(${incomingIsNewer}, VALUES(percentage), percentage),
           ${columns.lastWatched} = GREATEST(${columns.lastWatched}, VALUES(${columns.lastWatched}))`,
        [item.id, item.tmdbId, item.mediaType, item.title, item.posterPath, item.backdropPath,
          item.seasonNumber, item.episodeNumber, item.episodeTitle, item.progress, item.duration,
          item.percentage, item.lastWatched],
      );
      return sendJson(res, 200, { ok: true, id: item.id });
    }

    const match = pathname.match(/^\/api\/profiles\/brayan-mods\/history\/([^/]+)$/);
    if (match && req.method === 'DELETE') {
      let id;
      try { id = decodeURIComponent(match[1]); } catch { id = ''; }
      if (!/^(movie|tv)_\d+(?:_s\d+_e\d+)?$/.test(id)) {
        return sendJson(res, 400, { error: 'Identificador de histórico inválido.' });
      }
      const columns = await getHistoryColumnMap(db);
      await db.execute(`DELETE FROM cineflix_brayan_history WHERE ${columns.id} = ?`, [id]);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 405, { error: 'Método não permitido.' }, { Allow: 'GET, PUT, DELETE' });
  } catch (error) {
    if (error?.status) return sendJson(res, error.status, { error: error.message });
    const safeErrorCode = typeof error?.code === 'string' ? error.code : error?.name || 'unknown';
    console.error(`[Cineflix API] Falha ao processar solicitação de perfil (${safeErrorCode}).`);
    return sendJson(res, 503, { error: 'Serviço de perfil temporariamente indisponível.' });
  }
}
