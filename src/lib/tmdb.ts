import { Media } from './types';
import { requestJson } from './http';
import { pickByTitle } from './matching';

export const TMDB_KEYS = [
  '439c478a771f35c05022f9feabcca01c',
  'd64117f26031a428449f102ced3aba73'
];

const TMDB = 'https://api.tmdb.org/3';
const IMG = 'https://image.tmdb.org/t/p/w500';

function typePath(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

export function searchMulti(
  query: string,
  apiKey: string,
  baseHeaders: { [key: string]: string }
): Promise<any[]> {
  const url = TMDB + '/search/multi?query=' + encodeURIComponent(String(query || '')) +
    '&api_key=' + apiKey + '&language=en-US';
  return requestJson(url, {}, baseHeaders).then(function (data: any) {
    return (data && data.results) || [];
  });
}

export function resolveTitle(
  tmdbId: string,
  mediaType: string,
  keys: string[],
  baseHeaders: { [key: string]: string }
): Promise<string> {
  const id = String(tmdbId || '');
  if (id.indexOf('tt') === 0) {
    return requestJson('https://v3-cinemeta.strem.io/meta/' +
      (typePath(mediaType) === 'movie' ? 'movie' : 'series') + '/' + id + '.json', {}, baseHeaders)
      .then(function (data: any) { return (data && data.meta && data.meta.name) || ''; })
      .catch(function () { return ''; });
  }
  if (!/^\d+$/.test(id)) return Promise.resolve(id);

  let index = 0;
  function next(): Promise<string> {
    if (index >= keys.length) return Promise.resolve('');
    const url = TMDB + '/' + typePath(mediaType) + '/' + id +
      '?api_key=' + keys[index++] + '&language=en-US';
    return requestJson(url, {}, baseHeaders).then(function (data: any) {
      if (!data || data.success === false) return next();
      return (data.title || data.name || data.original_title || data.original_name) || '';
    }).catch(function () { return next(); });
  }
  return next();
}

export function fetchDetails(
  id: string,
  mediaType: string,
  apiKey: string,
  baseHeaders: { [key: string]: string }
): Promise<Media | null> {
  const url = TMDB + '/' + typePath(mediaType) + '/' + id +
    '?api_key=' + apiKey + '&language=en-US&append_to_response=credits';
  return requestJson(url, {}, baseHeaders).then(function (data: any) {
    if (!data || data.success === false) return null;
    const genres: string[] = [];
    if (Array.isArray(data.genres)) {
      for (let i = 0; i < data.genres.length; i++) genres.push(data.genres[i].name);
    }
    const cast: string[] = [];
    if (data.credits && Array.isArray(data.credits.cast)) {
      for (let i = 0; i < data.credits.cast.length && i < 6; i++) cast.push(data.credits.cast[i].name);
    }
    const info: Media = {
      id: id,
      title: data.title || data.name || data.original_title || '',
      year: String((data.release_date || data.first_air_date || '').slice(0, 4)),
      imdbId: data.imdb_id || null,
      overview: data.overview || '',
      poster: data.poster_path ? IMG + data.poster_path : '',
      backdrop: data.backdrop_path ? IMG + data.backdrop_path : '',
      rating: data.vote_average || null,
      genres: genres,
      runtime: (function () {
        const value = data.runtime || (Array.isArray(data.episode_run_time) ?
          data.episode_run_time[0] : data.episode_run_time);
        const number = parseInt(value, 10);
        return isNaN(number) ? null : number;
      })(),
      cast: cast
    };
    return info;
  }).catch(function () { return null; });
}

export { pickByTitle };
