export const config = { runtime: 'edge' };

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

const KAIROU_BASE = 'https://www.kairou.space';

function extractCookieHeader(response: Response): string {
  const headersWithGetSetCookie = response.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies = typeof headersWithGetSetCookie.getSetCookie === 'function'
    ? headersWithGetSetCookie.getSetCookie()
    : [response.headers.get('set-cookie')].filter((value): value is string => Boolean(value));
  return setCookies
    .map((entry) => entry.split(';')[0].trim())
    .filter((pair) => pair.includes('='))
    .join('; ');
}

async function fetchKairouSessionCookie(signal: AbortSignal): Promise<string> {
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
      signal,
    });
    if (!response.ok) return '';
    return extractCookieHeader(response);
  } catch {
    return '';
  }
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse(405, { error: 'Método não permitido.' });
  }

  const query = new URL(request.url).searchParams;
  const type = query.get('type');
  const tmdbId = Number(query.get('tmdbId'));
  const season = Number(query.get('season') ?? '1');
  const episode = Number(query.get('episode') ?? '1');
  const imdbId = query.get('imdbId');

  if (!['movie', 'series'].includes(type ?? '')
    || !Number.isSafeInteger(tmdbId) || tmdbId < 1
    || !Number.isInteger(season) || season < 0 || season > 999
    || !Number.isInteger(episode) || episode < 1 || episode > 9999
    || (imdbId && !/^tt\d{1,12}$/i.test(imdbId))) {
    return jsonResponse(400, { error: 'Parâmetros de mídia inválidos.' });
  }

  const upstreamQuery = new URLSearchParams({
    type: type as 'movie' | 'series',
    season: String(season),
    episode: String(episode),
    tmdbId: String(tmdbId),
    _cb: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  });
  if (imdbId) upstreamQuery.set('imdbId', imdbId);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const cookie = await fetchKairouSessionCookie(controller.signal);
    const upstream = await fetch(`${KAIROU_BASE}/api/extract?${upstreamQuery}`, {
      headers: {
        Accept: 'application/json',
        Origin: KAIROU_BASE,
        Referer: `${KAIROU_BASE}/`,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!upstream.ok) {
      return jsonResponse(502, { error: 'O serviço de fontes está temporariamente indisponível.' });
    }

    const data = await upstream.json();
    const sources = Array.isArray(data?.sources)
      ? data.sources
      : Array.isArray(data?.streams) ? data.streams : null;
    if (!sources) {
      return jsonResponse(502, { error: 'Resposta inválida do serviço de fontes.' });
    }
    return jsonResponse(200, { sources });
  } catch {
    return jsonResponse(502, { error: 'Não foi possível consultar o serviço de fontes.' });
  } finally {
    clearTimeout(timer);
  }
}
