import axios from 'axios';

const API_KEY = 'b07e721c77daa9ef0f0d429764a11a20';
const BASE_URL = 'https://api.themoviedb.org/3';

export const tmdb = axios.create({
  baseURL: BASE_URL,
  timeout: 8000,
  params: {
    api_key: API_KEY,
    language: 'pt-BR',
  },
});

export const getImageUrl = (path: string | null, size: 'w500' | 'w780' | 'original' = 'w500') => {
  if (!path) return 'https://via.placeholder.com/500x750?text=Sem+Imagem';
  if (path.startsWith('http')) return path; // capas vindas da nova API
  return `https://image.tmdb.org/t/p/${size}${path}`;
};
