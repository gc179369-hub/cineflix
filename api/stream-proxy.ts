export const config = { runtime: 'edge' };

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

function matchesHost(hostname: string, suffixes: string[]): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return false;
  }
  return suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function allowedTarget(url: URL): boolean {
  return (url.protocol === 'https:' || url.protocol === 'http:')
    && !url.username && !url.password && !url.hash
    && (ROTATING_WORKER_HOST.test(url.hostname.toLowerCase())
      || matchesHost(url.hostname, ALLOWED_HOST_SUFFIXES));
}

function selectedReferer(_target: URL, requested: string | null): string | null {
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

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export default async function handler(request: Request): Promise<Response> {
  const requestUrl = new URL(request.url);
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Allow': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range, If-Range, Accept, Content-Type',
        'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length, Content-Type, ETag',
        'Cache-Control': 'no-store',
      },
    });
  }
  if (requestUrl.searchParams.get('health') === '1' && request.method === 'GET') {
    return jsonResponse(200, { ok: true, relay: 'cineflix-vercel' });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, { error: 'Método não permitido.' });
  }

  const rawUrl = requestUrl.searchParams.get('url');
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) {
    return jsonResponse(400, { error: 'URL de origem ausente ou inválida.' });
  }
  let target: URL;
  try { target = new URL(rawUrl); } catch {
    return jsonResponse(400, { error: 'URL de origem inválida.' });
  }
  if (!allowedTarget(target)) {
    return jsonResponse(403, { error: 'O domínio da fonte não está autorizado no relay.' });
  }

  const headers = new Headers();
  for (const name of ['range', 'if-range', 'accept', 'accept-language']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const userAgent = request.headers.get('user-agent');
  headers.set('User-Agent', userAgent && userAgent.length <= 512 && !/[\r\n]/.test(userAgent)
    ? userAgent
    : FALLBACK_USER_AGENT);
  const referer = selectedReferer(target, requestUrl.searchParams.get('ref'));
  if (referer) headers.set('Referer', referer);

  const controller = new AbortController();
  const abortRequest = () => controller.abort();
  request.signal.addEventListener('abort', abortRequest, { once: true });
  const timer = setTimeout(abortRequest, 20_000);
  try {
    let upstream: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      upstream = await fetch(target.toString(), {
        method: request.method,
        headers,
        redirect: 'manual',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!REDIRECT_STATUSES.has(upstream.status)) break;
      const location = upstream.headers.get('location');
      await upstream.body?.cancel();
      if (!location || hop === MAX_REDIRECTS) {
        return jsonResponse(502, { error: 'A fonte não concluiu os redirecionamentos permitidos.' });
      }
      let next: URL;
      try { next = new URL(location, target); } catch {
        return jsonResponse(502, { error: 'O redirecionamento da fonte é inválido.' });
      }
      if (!allowedTarget(next)) {
        return jsonResponse(502, { error: 'A fonte redirecionou para um domínio não autorizado.' });
      }
      target = next;
      headers.delete('Referer');
      const nextReferer = selectedReferer(target, requestUrl.searchParams.get('ref'));
      if (nextReferer) headers.set('Referer', nextReferer);
    }
    if (!upstream) return jsonResponse(502, { error: 'A fonte não retornou resposta.' });

    clearTimeout(timer);
    request.signal.removeEventListener('abort', abortRequest);
    const responseHeaders = new Headers({
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'Vary': 'Range',
    });
    for (const name of RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    if (/application\/octet-stream/i.test(responseHeaders.get('content-type') || '') && /\.mp4$/i.test(target.pathname)) {
      responseHeaders.set('Content-Type', 'video/mp4');
    }
    return new Response(request.method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    return jsonResponse(502, { error: 'Não foi possível conectar à fonte.' });
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', abortRequest);
  }
}
