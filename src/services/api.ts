import { tmdb } from './tmdb';
import { newApiGet, NEW_ENDPOINTS, extractList, mapNewItem, isNewApiAvailable } from './newApi';

export interface MediaItem {
  id: number;
  title?: string;
  name?: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  media_type?: 'movie' | 'tv';
  vote_average: number;
  release_date?: string;
  first_air_date?: string;
  genre_ids: number[];
}

interface Paginated<T> {
  page?: number;
  results: T[];
  total_pages?: number;
}

async function tryNew(path: string, params: Record<string, any> = {}): Promise<MediaItem[] | null> {
  if (isNewApiAvailable() === false) return null;
  const data = await newApiGet(path, params);
  const list = extractList(data);
  return list.length ? list.map(mapNewItem) : null;
}

const tag = (t: 'movie' | 'tv') => (i: MediaItem) => ({ ...i, media_type: t });

export const api = {
  getTrending: async (page = 1) =>
    (await tryNew(NEW_ENDPOINTS.homeVideos, { page })) ??
    (await tmdb.get<Paginated<MediaItem>>('/trending/all/week', { params: { page } })).data.results,

  getPopularMovies: async (page = 1, sort: 'popular' | 'top_rated' | 'latest' = 'popular') => {
    if (page === 1 && sort === 'popular') {
      const fromNew = await tryNew(NEW_ENDPOINTS.typeList, { type_id: 1, page });
      if (fromNew) return fromNew;
    }
    const endpoint =
      sort === 'top_rated' ? '/movie/top_rated' :
      sort === 'latest' ? '/movie/now_playing' : '/movie/popular';
    const { data } = await tmdb.get<Paginated<MediaItem>>(endpoint, { params: { page } });
    return data.results.map(tag('movie'));
  },

  getPopularSeries: async (page = 1, sort: 'popular' | 'top_rated' | 'latest' = 'popular') => {
    if (page === 1 && sort === 'popular') {
      const fromNew = await tryNew(NEW_ENDPOINTS.typeList, { type_id: 2, page });
      if (fromNew) return fromNew;
    }
    const endpoint =
      sort === 'top_rated' ? '/tv/top_rated' :
      sort === 'latest' ? '/tv/on_the_air' : '/tv/popular';
    const { data } = await tmdb.get<Paginated<MediaItem>>(endpoint, { params: { page } });
    return data.results.map(tag('tv'));
  },

  getAnimes: async (page = 1, sort: 'popular' | 'top_rated' | 'latest' = 'popular') => {
    if (page === 1 && sort === 'popular') {
      const fromNew = await tryNew(NEW_ENDPOINTS.typeList, { type_id: 4, page });
      if (fromNew) return fromNew;
    }
    const sortBy =
      sort === 'top_rated' ? 'vote_average.desc' :
      sort === 'latest' ? 'first_air_date.desc' : 'popularity.desc';
    const extraParams: Record<string, any> = {
      with_genres: '16',
      with_original_language: 'ja',
      sort_by: sortBy,
      page,
    };
    if (sort === 'top_rated') extraParams['vote_count.gte'] = 100;
    const { data } = await tmdb.get<Paginated<MediaItem>>('/discover/tv', { params: extraParams });
    return data.results.map(tag('tv'));
  },

  getCartoons: async (page = 1, sort: 'popular' | 'top_rated' | 'latest' = 'popular') => {
    if (page === 1 && sort === 'popular') {
      const fromNew = await tryNew(NEW_ENDPOINTS.topicList, { page });
      if (fromNew) return fromNew;
    }
    const sortBy =
      sort === 'top_rated' ? 'vote_average.desc' :
      sort === 'latest' ? 'first_air_date.desc' : 'popularity.desc';
    const extraParams: Record<string, any> = {
      with_genres: '16',
      without_original_language: 'ja',
      sort_by: sortBy,
      page,
    };
    if (sort === 'top_rated') extraParams['vote_count.gte'] = 50;
    const { data } = await tmdb.get<Paginated<MediaItem>>('/discover/tv', { params: extraParams });
    return data.results.map(tag('tv'));
  },

  getRecommendations: async (id: string, type: 'movie' | 'tv', title = '') => {
    const normalize = (items: MediaItem[] = []) => {
      const seen = new Set<number>([Number(id)]);
      return items
        .filter((item) => item && Number.isFinite(Number(item.id)) && !seen.has(Number(item.id)))
        .filter((item) => {
          seen.add(Number(item.id));
          return true;
        })
        .map(tag(type));
    };

    try {
      const { data } = await tmdb.get<Paginated<MediaItem>>(`/${type}/${id}/recommendations`);
      const recommended = normalize(data.results);
      if (recommended.length) return recommended;
    } catch {
      // IDs vindos de uma API externa podem não pertencer ao catálogo TMDb.
    }

    try {
      const { data } = await tmdb.get<Paginated<MediaItem>>(`/${type}/${id}/similar`);
      const similar = normalize(data.results);
      if (similar.length) return similar;
    } catch {
      // Se o endpoint por ID falhar, tenta localizar pela obra/franquia.
    }

    const searchTerms = Array.from(new Set([title.trim(), title.split(':')[0].trim()].filter(Boolean)));
    for (const query of searchTerms) {
      try {
        const { data } = await tmdb.get<Paginated<MediaItem>>('/search/multi', { params: { query } });
        const matches = (data.results || []).filter((item) => item.media_type === type);
        const related = normalize(matches);
        if (related.length) return related;
      } catch {
        // Mantém a seção na página, mesmo que a API não responda.
      }
    }

    return [];
  },

  search: async (query: string, page = 1) =>
    (await tryNew(NEW_ENDPOINTS.search, { keyword: query, wd: query, page })) ??
    (await tmdb.get<Paginated<MediaItem>>('/search/multi', { params: { query, page } }))
      .data.results.filter((i) => i.media_type === 'movie' || i.media_type === 'tv'),

  getDetails: async (id: string, type: 'movie' | 'tv') => {
    if (isNewApiAvailable()) {
      const info = await newApiGet(NEW_ENDPOINTS.vodInfo, { id, vod_id: id });
      if (info && (info.vod_name || info.name)) {
        const m = mapNewItem(info);
        let seasons = type === 'tv'
          ? info.seasons ?? info.vod_seasons ?? info.season_list ?? info.vod_season_list
          : undefined;

        if (type === 'tv') {
          try {
            const { data } = await tmdb.get(`/tv/${id}`);
            if (Array.isArray(data.seasons) && data.seasons.length > 0) seasons = data.seasons;
          } catch {
            // A série pode vir de um catálogo externo sem ID TMDb correspondente.
          }

          if (Array.isArray(seasons)) {
            seasons = seasons.map((season: any, index: number) => {
              const seasonNumber = Number(season.season_number ?? season.season ?? index);
              return {
                ...season,
                id: season.id ?? season.season_id ?? `${m.id}-${seasonNumber}`,
                season_number: seasonNumber,
                name: season.name ?? season.title ?? `Temporada ${seasonNumber}`,
              };
            });
          } else {
            seasons = [];
          }
        }

        return { ...m, genres: [], seasons };
      }
    }
    const { data } = await tmdb.get(`/${type}/${id}`);
    return data;
  },

  getSeasonEpisodes: async (tvId: string, seasonNumber: number) => {
    const { data } = await tmdb.get(`/tv/${tvId}/season/${seasonNumber}`);
    return data.episodes;
  },
};
