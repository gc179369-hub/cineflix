import { tmdb } from './tmdb';

export interface DirectSubtitle {
  id: string;
  url: string;
  language: string;
  label: string;
}

export interface DirectStream {
  id: string;
  provider: string;
  label: string;
  url: string;
  subtitles?: DirectSubtitle[];
  isHls: boolean;
  quality: string;
  qualityRank: number;
  isDubbed: boolean;
  seeds?: number;
  size?: string;
  /** True se a origem usa um relay ou o ticket MP4 same-origin do projeto. */
  proxied?: boolean;
  /** Reconsulta o provedor e devolve a URL/token atual desta opção. */
  renew?: () => Promise<string | null>;
}

interface Addon {
  host: string;
  name: string;
}

type RelayKind = 'local' | 'worker' | 'direct';
type RelayMode = 'local' | 'worker';
let relayMode: RelayMode = 'worker';
let relayModeRequest: Promise<RelayMode> | null = null;
interface MediaCandidate {
  url: string;
  kind: RelayKind;
  proxied: boolean;
}

// Preserva os sete provedores da versão atualizada e os add-ons usados pelo original.
const ADDONS: Addon[] = [
  { host: 'https://addon.thsolucoes.site', name: 'CS Dublado' },
  { host: 'https://fenixflix.fenixhub.online', name: 'FenixFlix' },
  { host: 'https://magnetflix.flixbr.online', name: 'MagnetFlix' },
  { host: 'https://pleiadesstream.duckdns.org/addon/pleiades', name: 'Pleiades' },
  { host: 'https://bscine.alwaysdata.net', name: 'BsCine' },
  { host: 'https://froststream.cloutteam.com', name: 'FrostStream' },
  { host: 'https://bestcine.dpdns.org', name: 'BestCine' },
];

const TIMEOUT_MS = 7_000;
const KAIRON_TIMEOUT_MS = 15_000;
const KAIRON = 'https://www.kairou.space';
const LOW_TRUST_HOSTS = ['koyeb.app', 'squareweb.app', 'shardweb.app', 'archive.org', 'v-net.work'];

export function buildStreamPath(id: string, isSeries: boolean, season = 1, episode = 1): string {
  return isSeries
    ? `/stream/series/${id}:${season}:${episode}.json`
    : `/stream/movie/${id}.json`;
}

export async function getImdbId(
  tmdbId: number,
  type: 'movie' | 'tv',
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const { data } = await tmdb.get(`/${type}/${tmdbId}/external_ids`, { signal });
    return typeof data?.imdb_id === 'string' && data.imdb_id ? data.imdb_id : null;
  } catch {
    return null;
  }
}

async function getJSON(url: string, signal?: AbortSignal, timeoutMs = TIMEOUT_MS): Promise<any | null> {
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const abortParent = () => controller.abort();
  signal?.addEventListener('abort', abortParent, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortParent);
  }
}

function makeWorkerRelayUrl(url: string, referer?: string): string {
  const params = new URLSearchParams({ cf: '0', url });
  if (referer) params.set('referer', referer);
  return `${KAIRON}/api/proxy?${params.toString()}`;
}

function makeLocalRelayUrl(url: string, referer?: string): string {
  const params = new URLSearchParams({ url });
  if (referer) params.set('ref', referer);
  return `/api/stream-proxy?${params.toString()}`;
}

/** Prefere o relay same-origin do Preview/Vercel; usa Kairou como fallback legado. */
async function getRelayMode(): Promise<RelayMode> {
  if (relayModeRequest) return relayModeRequest;
  relayModeRequest = (async () => {
    if (typeof window === 'undefined') return 'worker';
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1_500);
    try {
      const response = await fetch('/api/stream-proxy?health=1', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.headers.get('content-type')?.includes('application/json')) return 'worker';
      const result = await response.json();
      relayMode = response.ok && result?.ok === true ? 'local' : 'worker';
      return relayMode;
    } catch {
      relayMode = 'worker';
      return relayMode;
    } finally {
      window.clearTimeout(timer);
    }
  })();
  return relayModeRequest;
}

function providerReferer(rawUrl: string, fallback?: string): string | undefined {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (host.endsWith('zunderflix.lat')) return 'https://zunderflix.lat/';
    if (host.endsWith('fenixflix.fenixhub.online')) return 'https://fenixflix.fenixhub.online/';
    if (host.endsWith('cnvods.com')) return 'https://cnvods.com/';
    if (host.endsWith('cloutteam.com')) return 'https://froststream.cloutteam.com/';
  } catch {
    // Relative media URLs use the provider's known origin as Referer.
  }
  return fallback;
}

function addonMediaReferer(addon: Addon, rawUrl: string): string | undefined {
  // FenixFlix bloqueia a mídia com Referer (SUSPENDED_ANTI_ATTACK).
  if (addon.name === 'FenixFlix') return undefined;
  return providerReferer(rawUrl, `${addon.host}/`);
}

/** Consulta o provedor e, se CORS ou a origem impedir a resposta, o Worker do original. */
async function getProviderJSON(url: string, signal?: AbortSignal, referer?: string): Promise<any | null> {
  if (await getRelayMode() === 'local') {
    const local = await getJSON(makeLocalRelayUrl(url, referer), signal);
    if (local !== null || signal?.aborted) return local;
  }
  const direct = await getJSON(url, signal);
  if (direct !== null || signal?.aborted) return direct;
  return getJSON(makeWorkerRelayUrl(url, referer), signal);
}

function mediaCandidates(rawUrl: string, referer?: string): MediaCandidate[] {
  let upstream: URL;
  try {
    upstream = new URL(rawUrl.trim(), KAIRON);
  } catch {
    return [];
  }
  if (upstream.protocol !== 'https:' && upstream.protocol !== 'http:') return [];

  // Os links Kairou em workers.dev já são relays de mídia; não os encadear de novo.
  if (upstream.hostname.toLowerCase().endsWith('.workers.dev')) {
    return [{ url: upstream.toString(), kind: 'direct', proxied: false }];
  }

  // Uma URL Kairou já é proxyada; não encadear outra camada de relay.
  if (upstream.hostname.toLowerCase() === 'www.kairou.space' && upstream.pathname.startsWith('/api/proxy')) {
    return [{ url: upstream.toString(), kind: 'worker', proxied: true }];
  }

  // O relay same-origin existente aceita somente esta origem HTTP exata.
  // Entregar a URL ao player aciona /api/media/prepare sem abrir proxy arbitrário.
  if (
    upstream.protocol === 'http:'
    && upstream.hostname.toLowerCase() === 'dbonline.tech-cdn.top'
    && upstream.pathname.toLowerCase().endsWith('.mp4')
  ) {
    return [{ url: upstream.toString(), kind: 'local', proxied: true }];
  }

  const upstreamReferer = providerReferer(upstream.toString(), referer);
  const local: MediaCandidate = {
    url: makeLocalRelayUrl(upstream.toString(), upstreamReferer),
    kind: 'local',
    proxied: true,
  };
  const direct: MediaCandidate = { url: upstream.toString(), kind: 'direct', proxied: false };
  const worker: MediaCandidate = {
    url: makeWorkerRelayUrl(upstream.toString(), upstreamReferer),
    kind: 'worker',
    proxied: true,
  };
  if (relayMode === 'local') {
    // O relay same-origin mantém a página HTTPS compatível com fontes HTTP e Range MP4.
    return upstream.protocol === 'https:' ? [local, worker, direct] : [local, worker];
  }
  // HTTP nunca fica como única opção sob uma página HTTPS.
  if (upstream.protocol === 'http:' || upstreamReferer) {
    return upstream.protocol === 'https:' ? [worker, direct] : [worker];
  }
  return [direct, worker];
}

function parseQuality(text: string, url = ''): { quality: string; rank: number } {
  const haystack = `${text} ${url.split('?')[0]}`.toLowerCase();
  if (/\b(4k|uhd|2160p?|ultra\s*hd)\b/.test(haystack)) return { quality: '4K', rank: 1 };
  if (/\b(1440p?|2k|qhd)\b/.test(haystack)) return { quality: '1440p', rank: 2 };
  if (/\b(1080p?|fhd|full\s*hd)\b/.test(haystack)) return { quality: '1080p', rank: 3 };
  if (/\b(720p?|hd)\b/.test(haystack)) return { quality: '720p', rank: 4 };
  if (/\b(480p?|sd)\b/.test(haystack)) return { quality: '480p', rank: 5 };
  return { quality: 'HD', rank: 6 };
}

function looksDubbed(text: string): boolean {
  const value = text.toLowerCase();
  return value.includes('dublado')
    || /\bdub\b/.test(value)
    || value.includes('pt-br')
    || value.includes('ptbr')
    || value.includes('português')
    || value.includes('portugues')
    || value.includes('brazilian')
    || value.includes('nacional')
    || value.includes('🇧🇷')
    || /\bcs\b/.test(value);
}

function isUsableUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  if (!/^https?:\/\//i.test(value) || /manutencao\.mp4|rickroll|honeypot/i.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isRejected(url: string): boolean {
  let decoded = url;
  try { decoded = decodeURIComponent(url); } catch { /* Mantém o valor original. */ }
  const value = decoded.toLowerCase();
  return !isUsableUrl(url)
    || value.includes('manutencao.mp4')
    || value.includes('rickroll')
    || value.includes('honeypot')
    || value.includes('koyeb.app')
    || value.includes('squareweb.app')
    || value.includes('shardweb.app')
    || value.includes('.mkv');
}

function isLowTrustUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return LOW_TRUST_HOSTS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch {
    return true;
  }
}

function scoreStream(stream: DirectStream): number {
  const dubbed = stream.isDubbed ? 10_000 : 0;
  const directFile = stream.isHls ? 0 : 2_000;
  const quality = (7 - stream.qualityRank) * 100;
  const lowTrust = isLowTrustUrl(stream.url) ? -5_000 : 0;
  return dubbed + directFile + quality + lowTrust;
}

function streamIdentity(url: string): string {
  try {
    const normalized = new URL(url);
    normalized.hash = '';
    normalized.searchParams.sort();
    return normalized.toString();
  } catch {
    return url;
  }
}

function sortAndDeduplicate(streams: DirectStream[]): DirectStream[] {
  const unique = new Map<string, DirectStream>();
  for (const stream of streams) {
    const key = streamIdentity(stream.url);
    const previous = unique.get(key);
    if (!previous || scoreStream(stream) > scoreStream(previous)) unique.set(key, stream);
  }
  return Array.from(unique.values()).sort((left, right) => scoreStream(right) - scoreStream(left));
}

function isHlsUrl(url: string): boolean {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return /\.m3u8$/.test(pathname) || /master\.txt$/.test(pathname);
  } catch {
    return /\.m3u8(?:\?|$)|master\.txt(?:\?|$)/i.test(url);
  }
}

function mediaPathIdentity(url: string): string | null {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.toLowerCase()}${parsed.pathname.toLowerCase()}`;
  } catch {
    return null;
  }
}

function mediaDescriptor(item: any): string {
  return [
    item?.title, item?.description, item?.name, item?.label, item?.quality,
    item?.providerName, item?.provider, item?.serverLabel, item?.resolution,
  ]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
    .filter(Boolean)
    .join(' | ');
}

/** Re-encontra a mesma entrada pelos metadados e caminho, não pela posição na resposta. */
function findMatchingFreshItem<T>(
  items: T[],
  originalItem: T,
  originalUrl: string,
  readUrl: (item: T) => unknown,
): T | null {
  const validItems = items.filter((item) => {
    const url = readUrl(item);
    return typeof url === 'string' && isUsableUrl(url) && !isRejected(url);
  });
  const expectedDescriptor = mediaDescriptor(originalItem);
  const expectedPath = mediaPathIdentity(originalUrl);

  if (expectedDescriptor) {
    const matchingDescriptors = validItems.filter((item) => mediaDescriptor(item) === expectedDescriptor);
    if (matchingDescriptors.length === 1) return matchingDescriptors[0];
    if (matchingDescriptors.length > 1 && expectedPath) {
      const samePath = matchingDescriptors.filter((item) => {
        const url = readUrl(item);
        return typeof url === 'string' && mediaPathIdentity(url) === expectedPath;
      });
      if (samePath.length === 1) return samePath[0];
    }
  }

  if (!expectedPath) return null;
  const matchingPaths = validItems.filter((item) => {
    const url = readUrl(item);
    return typeof url === 'string' && mediaPathIdentity(url) === expectedPath;
  });
  if (matchingPaths.length !== 1) return null;
  const pathMatch = matchingPaths[0];
  const matchedDescriptor = mediaDescriptor(pathMatch);
  return !expectedDescriptor || !matchedDescriptor || matchedDescriptor === expectedDescriptor
    ? pathMatch
    : null;
}

async function queryAddon(
  addon: Addon,
  id: string,
  isSeries: boolean,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<DirectStream[]> {
  if (signal?.aborted) return [];
  const path = buildStreamPath(id, isSeries, season, episode);
  const requestStreams = async (): Promise<any[]> => {
    // Alguns add-ons passaram a responder 403 quando o endpoint JSON recebe Referer.
    const json = await getProviderJSON(`${addon.host}${path}`, signal);
    return Array.isArray(json?.streams) ? json.streams : [];
  };

  const list = await requestStreams();
  if (signal?.aborted) return [];
  const results: DirectStream[] = [];
  list.forEach((raw: any, index: number) => {
    if (!raw || raw.infoHash || raw.behaviorHints?.p2p || isRejected(raw.url)) return;
    const sourceUrl = raw.url.trim();
    const descriptionParts = [raw.title, raw.description, raw.name]
      .filter((part): part is string => typeof part === 'string');
    const description = descriptionParts.join(' ').replace(/\s+/g, ' ').trim();
    const { quality, rank } = parseQuality(description, sourceUrl);
    const isHls = isHlsUrl(sourceUrl) || raw.nativeHls === true || raw.hls === true;
    const subtitles: DirectSubtitle[] = Array.isArray(raw.subtitles)
      ? raw.subtitles.flatMap((subtitle: any, subtitleIndex: number) => {
        if (!subtitle || !isUsableUrl(subtitle.url)) return [];
        const language = String(subtitle.lang ?? subtitle.language ?? 'und');
        return [{
          id: `${addon.name}-${id}-${index}-subtitle-${subtitleIndex}`,
          url: subtitle.url.trim(),
          language,
          label: String(subtitle.label ?? subtitle.name ?? subtitle.language ?? language),
        }];
      })
      : [];
    const label = String(raw.title ?? raw.description ?? raw.name ?? 'Opção');
    const candidates = mediaCandidates(sourceUrl, addonMediaReferer(addon, sourceUrl));
    candidates.forEach((candidate) => {
      results.push({
        id: `${addon.name}-${id}-${index}-${candidate.kind}`.replace(/\s/g, ''),
        provider: candidate.kind === 'worker' ? `${addon.name} · Worker` : addon.name,
        label: label.replace(/\n/g, ' · ').trim(),
        url: candidate.url,
        subtitles: subtitles.length ? subtitles : undefined,
        isHls,
        quality,
        qualityRank: rank,
        isDubbed: looksDubbed(`${description} ${sourceUrl}`),
        size: (description.match(/💾\s*([\d.]+\s*[GM]B)/i) || [])[1],
        seeds: typeof raw.seeds === 'number' ? raw.seeds : undefined,
        proxied: candidate.proxied,
        renew: async () => {
          const fresh = await requestStreams();
          const freshItem = findMatchingFreshItem(fresh, raw, sourceUrl, (item: any) => item?.url);
          const freshUrl = freshItem?.url;
          if (typeof freshUrl !== 'string' || isRejected(freshUrl)) return null;
          const refreshed = mediaCandidates(freshUrl, addonMediaReferer(addon, freshUrl));
          return refreshed.find((item) => item.kind === candidate.kind)?.url ?? refreshed[0]?.url ?? null;
        },
      });
    });
  });
  return results;
}

async function fetchZunderflix(
  tmdbId: number,
  isSeries: boolean,
  season: number,
  episode: number,
  audio: 'dub' | 'leg',
  signal?: AbortSignal,
): Promise<DirectStream[]> {
  const params = new URLSearchParams({ id: String(tmdbId), audio });
  if (isSeries) {
    params.set('s', String(season));
    params.set('e', String(episode));
  }
  const requestSources = async (): Promise<any[]> => {
    const json = await getProviderJSON(
      `https://zunderflix.lat/api/media/sources?${params.toString()}`,
      signal,
      'https://zunderflix.lat/',
    );
    return Array.isArray(json?.sources) ? json.sources : [];
  };
  const list = await requestSources();
  if (signal?.aborted) return [];
  const results: DirectStream[] = [];
  list.forEach((item: any, index: number) => {
    const path = item?.src;
    if (typeof path !== 'string' || !path) return;
    const rawUrl = path.startsWith('http') ? path : `https://zunderflix.lat${path}`;
    if (isRejected(rawUrl)) return;
    const candidates = mediaCandidates(rawUrl, 'https://zunderflix.lat/');
    const { quality, rank } = parseQuality(item?.label || '', rawUrl);
    const isHls = /\.m3u8/i.test(path) || item?.nativeHls === true || item?.hls === true;
    candidates.forEach((candidate) => {
      results.push({
        id: `zunder-${audio}-${index}-${candidate.kind}`,
        provider: `ZunderFlix${candidate.kind === 'worker' ? ' · Worker' : ''}`,
        label: `${audio === 'dub' ? 'Dublado PT-BR' : 'Legendado'} · Opção ${index + 1}`,
        url: candidate.url,
        isHls,
        quality: item?.label && /\d{3,4}p/i.test(item.label) ? item.label : quality,
        qualityRank: rank,
        isDubbed: audio === 'dub',
        proxied: candidate.proxied,
        renew: async () => {
          const fresh = await requestSources();
          const freshItem = findMatchingFreshItem(fresh, item, rawUrl, (entry: any) => {
            const sourcePath = entry?.src;
            if (typeof sourcePath !== 'string' || !sourcePath) return null;
            return sourcePath.startsWith('http') ? sourcePath : `https://zunderflix.lat${sourcePath}`;
          });
          const freshPath = freshItem?.src;
          if (typeof freshPath !== 'string' || !freshPath) return null;
          const freshUrl = freshPath.startsWith('http') ? freshPath : `https://zunderflix.lat${freshPath}`;
          const refreshed = mediaCandidates(freshUrl, 'https://zunderflix.lat/');
          return refreshed.find((entry) => entry.kind === candidate.kind)?.url ?? refreshed[0]?.url ?? null;
        },
      });
    });
  });
  return results;
}

async function fetchKairouExtract(
  tmdbId: number,
  isSeries: boolean,
  season: number,
  episode: number,
  imdbId: string | null,
  signal?: AbortSignal,
): Promise<DirectStream[]> {
  const baseParams = new URLSearchParams({
    type: isSeries ? 'series' : 'movie',
    season: String(season),
    episode: String(episode),
    tmdbId: String(tmdbId),
  });
  if (imdbId) baseParams.set('imdbId', imdbId);
  const requestStreams = async (): Promise<any[]> => {
    const params = new URLSearchParams(baseParams);
    params.set('_cb', `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const endpoint = typeof window !== 'undefined' ? '/api/stream-extract' : `${KAIRON}/api/extract`;
    const json = await getJSON(`${endpoint}?${params.toString()}`, signal, KAIRON_TIMEOUT_MS);
    if (Array.isArray(json?.sources)) return json.sources;
    return Array.isArray(json?.streams) ? json.streams : [];
  };
  const list = await requestStreams();
  if (signal?.aborted) return [];
  const results: DirectStream[] = [];
  list.forEach((item: any, index: number) => {
    const rawUrl = item?.url;
    if (typeof rawUrl !== 'string' || !rawUrl || item.infoHash) return;
    let absoluteUrl: string;
    try { absoluteUrl = new URL(rawUrl, KAIRON).toString(); } catch { return; }
    if (isRejected(absoluteUrl)) return;
    const text = [
      item.providerName, item.provider, item.serverLabel, item.title,
      item.name, item.quality, item.resolution,
    ].filter((value): value is string => typeof value === 'string').join(' ');
    const candidates = mediaCandidates(absoluteUrl, `${KAIRON}/`);
    const parsed = parseQuality(text, absoluteUrl);
    const isHls = item.isHls === true || item.type === 'hls' || item.kind === 'hls' || isHlsUrl(absoluteUrl);
    const providerLabel = String(item.providerName || item.provider || item.name || item.serverLabel || 'Worker alta velocidade');
    const quality = item.quality || item.resolution || (item.height ? `${item.height}p` : parsed.quality);
    candidates.forEach((candidate) => {
      results.push({
        id: `kairou-${index}-${candidate.kind}`,
        provider: 'Kairou Worker',
        label: `${providerLabel.replace(/\s*\[[^\]]*\]$/, '')} · ${candidate.kind}`,
        url: candidate.url,
        isHls,
        quality,
        qualityRank: Number.isFinite(Number(item.rank)) ? Number(item.rank) : parsed.rank,
        isDubbed: looksDubbed(text) || item.isDub === true || item.isDubbed === true,
        proxied: candidate.proxied,
        renew: async () => {
          const fresh = await requestStreams();
          const freshItem = findMatchingFreshItem(fresh, item, absoluteUrl, (entry: any) => {
            const value = entry?.url;
            if (typeof value !== 'string' || !value) return null;
            try { return new URL(value, KAIRON).toString(); } catch { return null; }
          });
          const freshRaw = freshItem?.url;
          if (typeof freshRaw !== 'string' || !freshRaw) return null;
          let freshUrl: string;
          try { freshUrl = new URL(freshRaw, KAIRON).toString(); } catch { return null; }
          const refreshed = mediaCandidates(freshUrl, `${KAIRON}/`);
          return refreshed.find((entry) => entry.kind === candidate.kind)?.url ?? refreshed[0]?.url ?? null;
        },
      });
    });
  });
  return results;
}

/** Consulta TMDb imediatamente, IMDb em paralelo e agrega respostas sem cache.
 * A estratégia de CORS, token e relay segue o projeto original; provedores adicionais
 * e o contrato DirectStream permanecem compatíveis com o site atualizado.
 */
export async function findDirectStreams(
  params: {
    tmdbId: number;
    type: 'movie' | 'tv';
    season?: number;
    episode?: number;
  },
  signal?: AbortSignal,
  onPartial?: (streams: DirectStream[]) => void,
): Promise<{ streams: DirectStream[]; imdbId: string | null }> {
  if (!Number.isSafeInteger(params.tmdbId) || params.tmdbId < 1 || signal?.aborted) {
    return { streams: [], imdbId: null };
  }

  const isSeries = params.type === 'tv';
  const season = Number.isInteger(params.season) && (params.season as number) >= 0 ? params.season as number : 1;
  const episode = Number.isInteger(params.episode) && (params.episode as number) > 0 ? params.episode as number : 1;
  const imdbRequest = getImdbId(params.tmdbId, params.type, signal);
  const byUrl = new Map<string, DirectStream>();
  const mergeSources = (incoming: DirectStream[]) => {
    if (signal?.aborted || incoming.length === 0) return;
    for (const source of incoming) {
      if (!byUrl.has(source.url)) byUrl.set(source.url, source);
    }
    onPartial?.(sortAndDeduplicate(Array.from(byUrl.values())));
  };
  const collect = async (task: Promise<DirectStream[]>) => {
    try { mergeSources(await task); } catch { /* Uma origem indisponível não bloqueia as demais. */ }
  };

  const tasks: Promise<unknown>[] = ADDONS.map((addon) => collect(
    queryAddon(addon, `tmdb:${params.tmdbId}`, isSeries, season, episode, signal),
  ));
  tasks.push((async () => {
    const imdbId = await imdbRequest;
    if (!imdbId || signal?.aborted) return;
    await Promise.all(ADDONS.map((addon) => collect(
      queryAddon(addon, imdbId, isSeries, season, episode, signal),
    )));
  })());
  tasks.push(collect(fetchZunderflix(params.tmdbId, isSeries, season, episode, 'dub', signal)));
  tasks.push(collect(fetchZunderflix(params.tmdbId, isSeries, season, episode, 'leg', signal)));
  tasks.push((async () => {
    const imdbId = await imdbRequest;
    if (!signal?.aborted) {
      mergeSources(await fetchKairouExtract(params.tmdbId, isSeries, season, episode, imdbId, signal));
    }
  })());

  await Promise.allSettled(tasks);
  const streams = sortAndDeduplicate(Array.from(byUrl.values()));
  if (typeof window !== 'undefined' && !signal?.aborted) {
    console.info(
      `[CineFlix] Servidor 1 · ${streams.length} fontes para TMDb ${params.tmdbId}${isSeries ? ` T${season}:E${episode}` : ''}`,
      streams.slice(0, 4).map((stream) => `${stream.provider} ${stream.quality} ${stream.isDubbed ? 'DUB' : 'LEG'}`),
    );
  }
  return { streams, imdbId: await imdbRequest };
}
