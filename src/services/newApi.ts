// Integração com a nova API oficial: https://8hea.2vcz.com
// Observação: os endpoints podem exigir assinatura/headers do app original.
// Se responderem com erro, o adaptador em api.ts usa o TMDb como fallback.

export const NEW_API_BASE = 'https://8hea.2vcz.com';

export const NEW_ENDPOINTS = {
  typeList: '/api/type/get_list',
  topicList: '/api/topic/list',
  homeVideos: '/sunshine/video/showHomePageVideosForPage',
  vodInfo: '/api/vod/info_new',
  search: '/api/search/result',
} as const;

let apiAvailable: boolean | null = null;

const TIMEOUT = 6000;

export async function newApiGet<T = any>(path: string, params: Record<string, any> = {}): Promise<T | null> {
  if (apiAvailable === false) return null;
  const url = new URL(NEW_API_BASE + path);
  Object.entries(params).forEach(([k, v]) => v !== undefined && url.searchParams.set(k, String(v)));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(url.toString(), { signal: ctrl.signal });
    const text = await res.text();
    try {
      const json = JSON.parse(text);
      // Formatos comuns: { code: 0|200, data: ... }
      if (json && (json.code === 0 || json.code === 200 || json.data)) return (json.data ?? json) as T;
      return null;
    } catch {
      return null; // resposta não-JSON (ex: "system err-or")
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Mapeia um item genérico da nova API para o formato usado pela interface
export function mapNewItem(raw: any) {
  const isTv = Number(raw.type_id ?? raw.vod_type ?? 1) !== 1 || !!raw.vod_serial;
  return {
    id: Number(raw.vod_id ?? raw.id),
    title: raw.vod_name ?? raw.name ?? raw.title,
    name: raw.vod_name ?? raw.name ?? raw.title,
    overview: (raw.vod_blurb ?? raw.vod_content ?? raw.description ?? '').replace(/<[^>]+>/g, ''),
    poster_path: raw.vod_pic ?? raw.cover ?? raw.pic ?? null,
    backdrop_path: raw.vod_pic_slide ?? raw.vod_pic ?? raw.cover ?? null,
    vote_average: Number(raw.vod_score ?? raw.score ?? 0),
    release_date: raw.vod_year ? `${raw.vod_year}-01-01` : undefined,
    genre_ids: [],
    media_type: (isTv ? 'tv' : 'movie') as 'movie' | 'tv',
    source: 'new' as const,
  };
}

export function extractList(data: any): any[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  return data.list ?? data.items ?? data.videos ?? data.records ?? [];
}

// Teste/validação executado ao carregar a página
export async function runApiHealthCheck() {
  console.groupCollapsed('%c[CineFlix] Teste da API 8hea.2vcz.com', 'color:#e50914;font-weight:bold');
  const results: Record<string, string> = {};
  const checks = await Promise.all(
    Object.entries(NEW_ENDPOINTS).map(async ([name, path]) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT);
      try {
        const res = await fetch(NEW_API_BASE + path + (name === 'search' ? '?keyword=a' : ''), {
          signal: controller.signal,
        });
        const text = await res.text();
        let valid = false;
        try {
          const json = JSON.parse(text);
          const list = extractList(json.data ?? json);
          valid = !!json && (json.code === 0 || json.code === 200 || list.length > 0);
          if (valid && list[0]) console.log(`✔ ${name}: exemplo de capa →`, mapNewItem(list[0]).poster_path);
        } catch {
          // A API pode responder com texto simples ou erro não-JSON.
        }
        return { name, valid, message: valid ? `OK (${res.status})` : `Falhou: "${text.slice(0, 40)}"` };
      } catch (error: unknown) {
        const detail = error instanceof Error ? error.message : String(error);
        return { name, valid: false, message: `Erro de rede/CORS: ${detail}` };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  const ok = checks.filter((check) => check.valid).length;
  checks.forEach(({ name, message }) => {
    results[name] = message;
  });
  console.table(results);
  apiAvailable = ok > 0;
  console.log(
    apiAvailable
      ? '✅ Nova API respondendo. Usando 8hea.2vcz.com como fonte principal.'
      : '⚠️ Nova API não retornou dados válidos (provável assinatura exigida). Fallback automático para TMDb (pt-BR) ativado.'
  );
  console.groupEnd();
  return apiAvailable;
}

export const isNewApiAvailable = () => apiAvailable;
