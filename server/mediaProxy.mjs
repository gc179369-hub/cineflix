import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';

const ALLOWED_HOST = 'dbonline.tech-cdn.top';
const ALLOWED_REDIRECT_HOSTS = new Set(['zjo.lat']);
// O prefixo do Worker muda por link; restringir à conta exata observada, não a workers.dev geral.
const ROTATING_WORKER_HOST = /^[a-z0-9]+(?:-[a-z0-9]+)*\.8ee7klupb4z1\.workers\.dev$/;
const PREPARE_PATH = '/api/media/prepare';
const STREAM_PREFIX = '/api/media/mp4/';
const TICKET_TTL_MS = 60 * 60 * 1000;
const MAX_JSON_BYTES = 8 * 1024;
const MAX_URL_LENGTH = 4096;
const MAX_RANGE_LENGTH = 128;
const tickets = new Map();

function sendJson(res, status, value, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    const error = new Error('JSON required');
    error.status = 415;
    throw error;
  }
  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_JSON_BYTES) {
      const error = new Error('Request too large');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid JSON');
    return body;
  } catch {
    const error = new Error('Invalid JSON');
    error.status = 400;
    throw error;
  }
}

function approvedMp4Url(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_URL_LENGTH) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'http:'
    || url.hostname.toLowerCase() !== ALLOWED_HOST
    || (url.port !== '' && url.port !== '80')
    || url.username
    || url.password
    || url.hash
    || !url.pathname.toLowerCase().endsWith('.mp4')
  ) return null;
  return url;
}

function pruneTickets() {
  const now = Date.now();
  for (const [id, ticket] of tickets) {
    if (ticket.expiresAt <= now) tickets.delete(id);
  }
  while (tickets.size > 5000) {
    const oldest = tickets.keys().next().value;
    if (!oldest) break;
    tickets.delete(oldest);
  }
}

async function prepareTicket(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' }, { Allow: 'POST' });
    return true;
  }
  const body = await readJson(req);
  const target = approvedMp4Url(body.url);
  if (!target) {
    sendJson(res, 400, { error: 'Esta fonte MP4 não está autorizada para o relay.' });
    return true;
  }

  pruneTickets();
  const id = randomBytes(24).toString('base64url');
  tickets.set(id, { url: target.href, expiresAt: Date.now() + TICKET_TTL_MS });
  sendJson(res, 200, { url: `${STREAM_PREFIX}${id}` });
  return true;
}

function forwardHeaders(upstream) {
  const headers = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Range',
  };
  const contentType = upstream.headers.get('content-type');
  if (contentType && /^(video\/mp4|application\/octet-stream|binary\/octet-stream)(?:\s*;|$)/i.test(contentType)) {
    headers['Content-Type'] = contentType;
  }
  for (const name of ['content-length', 'content-range', 'etag', 'last-modified']) {
    const value = upstream.headers.get(name);
    if (value && !/[\r\n]/.test(value)) {
      headers[name.replace(/(^|-)([a-z])/g, (_match, dash, char) => `${dash}${char.toUpperCase()}`)] = value;
    }
  }
  return headers;
}

async function streamTicket(req, res, id) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Método não permitido.' }, { Allow: 'GET, HEAD' });
    return true;
  }
  const ticket = tickets.get(id);
  if (!ticket || ticket.expiresAt <= Date.now()) {
    tickets.delete(id);
    sendJson(res, 404, { error: 'A autorização temporária desta fonte expirou.' });
    return true;
  }

  const range = req.headers.range;
  if (range && (range.length > MAX_RANGE_LENGTH || !/^bytes=\d*-\d*$/.test(range))) {
    sendJson(res, 416, { error: 'Intervalo de bytes inválido.' }, { 'Content-Range': 'bytes */*' });
    return true;
  }

  ticket.expiresAt = Date.now() + TICKET_TTL_MS;
  const headers = new Headers({
    Accept: 'video/mp4,application/octet-stream;q=0.9,*/*;q=0.5',
    Referer: 'https://magnetflix.flixbr.online/',
  });
  if (range) headers.set('Range', range);
  const ifRange = req.headers['if-range'];
  if (typeof ifRange === 'string' && ifRange.length <= 256 && !/[\r\n]/.test(ifRange)) {
    headers.set('If-Range', ifRange);
  }

  const controller = new AbortController();
  let headerTimer;
  let upstream;
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    headerTimer = setTimeout(() => controller.abort(), 20_000);
    let currentUrl = ticket.url;
    for (let hop = 0; hop <= 3; hop += 1) {
      upstream = await fetch(currentUrl, {
        method: req.method,
        headers,
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (upstream.status < 300 || upstream.status >= 400) break;

      const location = upstream.headers.get('location');
      await upstream.body?.cancel();
      if (!location || hop === 3) {
        clearTimeout(headerTimer);
        headerTimer = undefined;
        sendJson(res, 502, { error: 'A origem MP4 não concluiu os redirecionamentos permitidos.' });
        return true;
      }
      let destination;
      try {
        destination = new URL(location, currentUrl);
      } catch {
        destination = null;
      }
      const safeDestination = destination
        && ['http:', 'https:'].includes(destination.protocol)
        && (ALLOWED_REDIRECT_HOSTS.has(destination.hostname.toLowerCase())
          || ROTATING_WORKER_HOST.test(destination.hostname.toLowerCase()))
        && !destination.username
        && !destination.password
        && !destination.hash
        && !destination.port;
      if (!safeDestination) {
        clearTimeout(headerTimer);
        headerTimer = undefined;
        sendJson(res, 502, { error: 'A origem MP4 redirecionou para um host não autorizado.' });
        return true;
      }
      currentUrl = destination.href;
    }
    clearTimeout(headerTimer);
    headerTimer = undefined;
    if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 416) {
      await upstream.body?.cancel();
      sendJson(res, 502, { error: 'O provedor não entregou um MP4 reproduzível.' });
      return true;
    }
    if (range && upstream.status !== 206 && upstream.status !== 416) {
      await upstream.body?.cancel();
      sendJson(res, 502, { error: 'O provedor não respeitou o intervalo de bytes solicitado.' });
      return true;
    }

    const upstreamType = upstream.headers.get('content-type');
    if (upstream.status !== 416 && upstreamType && !/^(video\/mp4|application\/octet-stream|binary\/octet-stream)(?:\s*;|$)/i.test(upstreamType)) {
      await upstream.body?.cancel();
      sendJson(res, 502, { error: 'A resposta do provedor não é um arquivo MP4.' });
      return true;
    }

    res.writeHead(upstream.status, forwardHeaders(upstream));
    if (req.method === 'HEAD' || !upstream.body) {
      await upstream.body?.cancel();
      res.end();
      return true;
    }
    Readable.fromWeb(upstream.body).on('error', () => {
      if (!res.destroyed) res.destroy();
    }).pipe(res);
    return true;
  } catch {
    if (headerTimer) clearTimeout(headerTimer);
    if (upstream?.body) await upstream.body.cancel().catch(() => undefined);
    sendJson(res, 502, { error: 'Não foi possível alcançar a origem MP4.' });
    return true;
  }
}

export async function handleMediaProxy(req, res, pathname) {
  if (pathname === PREPARE_PATH) {
    try {
      return await prepareTicket(req, res);
    } catch (error) {
      sendJson(res, Number.isInteger(error?.status) ? error.status : 400, {
        error: error?.status ? error.message : 'Não foi possível preparar a fonte MP4.',
      });
      return true;
    }
  }
  if (pathname.startsWith(STREAM_PREFIX)) {
    const id = pathname.slice(STREAM_PREFIX.length);
    if (!/^[A-Za-z0-9_-]{32}$/.test(id)) {
      sendJson(res, 404, { error: 'Fonte MP4 não encontrada.' });
      return true;
    }
    return await streamTicket(req, res, id);
  }
  return false;
}
