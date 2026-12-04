import { Readable } from 'node:stream';

const ALLOWED_HOST_SUFFIXES = [
  'kairou.space',
  'fenixflix.fenixhub.online',
  'addon.thsolucoes.site',
  'magnetflix.flixbr.online',
  'pleiadesstream.duckdns.org',
  'bscine.alwaysdata.net',
  'froststream.cloutteam.com',
  'bestcine.dpdns.org',
  'zunderflix.lat',
  'cnvods.com',
  'vodshuby.com',
  'vodis01.com',
  'cloudflarestorage.com',
  'cloutteam.com',
  'alwaysdata.net',
  'dpdns.org',
  'flixbr.online',
  'duckdns.org',
  'dbonline.tech-cdn.top',
  'zjo.lat',
  'archive.org',
  // CDN verificado como destino de redirect do FenixFlix.
  'vellocecdn.click',
];
const ALLOWED_REFERER_HOSTS = [
  'kairou.space',
  'zunderflix.lat',
  'fenixflix.fenixhub.online',
  'addon.thsolucoes.site',
  'magnetflix.flixbr.online',
  'pleiadesstream.duckdns.org',
  'cnvods.com',
  'cloutteam.com',
  'bscine.alwaysdata.net',
  'bestcine.dpdns.org',
];
// Inclui apenas namespaces de Worker verificados nos redirects dos provedores.
const ROTATING_WORKER_HOST = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:8ee7klupb4z1|sv8dpaxn8ok6)\.workers\.dev$/;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const RESPONSE_HEADERS = [
  'content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified',
];
const MAX_URL_LENGTH = 8192;
const MAX_REDIRECTS = 4;
const FALLBACK_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

function matchesHost(hostname, suffixes) {
  const host = String(hostname).toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return false;
  }
  return suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function allowedTarget(url) {
  const host = url.hostname.toLowerCase();
  const allowedWorker = ROTATING_WORKER_HOST.test(host);
  return (url.protocol === 'https:' || url.protocol === 'http:')
    && !url.username && !url.password && !url.hash
    && (allowedWorker || matchesHost(host, ALLOWED_HOST_SUFFIXES));
}

function selectedReferer(_target, requested) {
  if (requested) {
    try {
      const candidate = new URL(requested);
      if (candidate.protocol === 'https:' && matchesHost(candidate.hostname, ALLOWED_REFERER_HOSTS)) {
        return candidate.toString();
      }
    } catch {
      // Ignore invalid caller-supplied referrers.
    }
  }
  return null;
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function forwardHeaders(upstream, target) {
  const headers = {
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Range',
  };
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value && !/[\r\n]/.test(value)) {
      headers[name.replace(/(^|-)([a-z])/g, (_match, dash, char) => `${dash}${char.toUpperCase()}`)] = value;
    }
  }
  if (/application\/octet-stream/i.test(headers['Content-Type'] || '') && /\.mp4$/i.test(target.pathname)) {
    headers['Content-Type'] = 'video/mp4';
  }
  return headers;
}

export async function handleStreamProxy(req, res, pathname) {
  if (pathname !== '/api/stream-proxy') return false;
  const query = new URL(req.url || '/', 'http://cineflix.local').searchParams;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Allow': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, If-Range, Accept, Content-Type',
      'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length, Content-Type, ETag',
      'Cache-Control': 'no-store',
    });
    res.end();
    return true;
  }
  if (query.get('health') === '1' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, relay: 'cineflix-preview' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Método não permitido.' }, { Allow: 'GET, HEAD, OPTIONS' });
    return true;
  }

  const rawUrl = query.get('url');
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) {
    sendJson(res, 400, { error: 'URL de origem ausente ou inválida.' });
    return true;
  }
  let target;
  try { target = new URL(rawUrl); } catch {
    sendJson(res, 400, { error: 'URL de origem inválida.' });
    return true;
  }
  if (!allowedTarget(target)) {
    sendJson(res, 403, { error: 'O domínio da fonte não está autorizado no relay.' });
    return true;
  }

  const headers = new Headers();
  for (const name of ['range', 'if-range', 'accept', 'accept-language']) {
    const value = req.headers[name];
    if (typeof value === 'string' && value.length <= 512 && !/[\r\n]/.test(value)) headers.set(name, value);
  }
  const userAgent = req.headers['user-agent'];
  headers.set('User-Agent', typeof userAgent === 'string' && userAgent.length <= 512 && !/[\r\n]/.test(userAgent)
    ? userAgent
    : FALLBACK_USER_AGENT);
  const referer = selectedReferer(target, query.get('ref'));
  if (referer) headers.set('Referer', referer);

  const controller = new AbortController();
  let headerTimer;
  let upstream;
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    headerTimer = setTimeout(() => controller.abort(), 20_000);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      upstream = await fetch(target.toString(), {
        method: req.method,
        headers,
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!REDIRECT_STATUSES.has(upstream.status)) break;
      const location = upstream.headers.get('location');
      await upstream.body?.cancel();
      if (!location || hop === MAX_REDIRECTS) {
        clearTimeout(headerTimer);
        headerTimer = undefined;
        sendJson(res, 502, { error: 'A fonte não concluiu os redirecionamentos permitidos.' });
        return true;
      }
      let next;
      try { next = new URL(location, target); } catch { next = null; }
      if (!next || !allowedTarget(next)) {
        clearTimeout(headerTimer);
        headerTimer = undefined;
        sendJson(res, 502, { error: 'A fonte redirecionou para um domínio não autorizado.' });
        return true;
      }
      target = next;
      const nextReferer = selectedReferer(target, query.get('ref'));
      headers.delete('Referer');
      if (nextReferer) headers.set('Referer', nextReferer);
    }
    clearTimeout(headerTimer);
    headerTimer = undefined;
    if (!upstream) {
      sendJson(res, 502, { error: 'A fonte não retornou resposta.' });
      return true;
    }
    res.writeHead(upstream.status, forwardHeaders(upstream, target));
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
    if (!res.headersSent) sendJson(res, 502, { error: 'Não foi possível conectar à fonte.' });
    return true;
  }
}
