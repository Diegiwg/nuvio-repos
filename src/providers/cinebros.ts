import { Media, ProviderConfig, ProviderModule, Stream } from '../lib/types';
import { requestJson } from '../lib/http';
import { normalizeQuality, pickByTitle } from '../lib/matching';
import { fetchDetails, resolveTitle, searchMulti, TMDB_KEYS } from '../lib/tmdb';
import { applySourceInfo, formatName, makeStream } from '../lib/stream';
import { preflightStreams } from '../lib/preflight';

// CineBros: TypeScript source, bundled to build/providers/cinebros.js.
// Real endpoints only, all from status/cinebros.json and providers/cinebros.js:
//   - GET https://api.themoviedb.org/3/search/multi?api_key=<bundle key>&query=
//   - GET https://api.themoviedb.org/3/movie/<id> (optional TMDB details)
//   - GET https://medialink.chandlerjaramillojxcs.workers.dev/vod?tmdb=<id>&type=<movie|tv>[&season=&episode=]
//       -> {"ready":true,"url":"https://medialink.../stream/<id>/<token>"}
// The /stream/ URL is the worker's own HLS master playlist (live check showed
// #EXTM3U with 2160p/1080p variants); it is direct media, not an embed page.
// Because the URL is tokenized, allow_pre_fetch is false: no ticket is probed.

export const config: ProviderConfig = {
  id: 'cinebros',
  name: 'CineBros',
  base: 'https://cinebros.net',
  // Studied: the bundle search key serves TMDB /search/multi rows with
  // media_type 'movie'/'tv', and /vod was live-tested for both kinds
  // (tmdb=27205&type=movie and tmdb=84958&type=tv&season=1&episode=1).
  supportedTypes: ['movie', 'tv'],
  // Studied: the SvelteKit site UI and the observed TMDB rows are English;
  // the bundle search uses the default English TMDB query.
  contentLanguage: ['en'],
  // Studied: /vod returns a worker-hosted /stream/<id>/<token> master
  // playlist whose body starts with #EXTM3U (HLS variants observed).
  formats: ['m3u8'],
  // The /stream/ URL carries a token and may be short-lived: never probe it.
  allow_pre_fetch: false,
  nameStyle: 'rich',
  hasCustomEnricher: true
};

const LIBRARY = 'https://medialink.chandlerjaramillojxcs.workers.dev';
const TMDB_SEARCH_KEY = 'd64117f26031a428449f102ced3aba73';
const HEADERS: { [key: string]: string } = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, */*',
  'Referer': config.base + '/'
};
const STREAM_HEADERS: { [key: string]: string } = {
  'User-Agent': HEADERS['User-Agent'],
  'Accept': 'application/vnd.apple.mpegurl, application/json, */*',
  'Referer': LIBRARY + '/'
};

interface CineMedia extends Media {
  kind?: string;
  tmdbId?: string;
}

function wantedType(mediaType: string): string {
  return String(mediaType).toLowerCase().indexOf('movie') !== -1 ? 'movie' : 'tv';
}

function keys(userConfig: any): string[] {
  if (userConfig && userConfig.tmdbApiKey) return [userConfig.tmdbApiKey];
  if (userConfig && userConfig.tmdbKeys && userConfig.tmdbKeys.length) return userConfig.tmdbKeys;
  return TMDB_KEYS;
}

function details(id: string, type: string, userConfig: any): Promise<Media | null> {
  const list = keys(userConfig);
  let index = 0;
  function next(): Promise<Media | null> {
    if (index >= list.length) return Promise.resolve(null);
    return fetchDetails(id, type, list[index++], HEADERS).then(function (info: Media | null) {
      return info || next();
    });
  }
  return next();
}

export function findMedia(title: string, mediaType: string, userConfig?: any): Promise<Media | null> {
  const type = wantedType(mediaType);
  const query = String(title || '').trim();
  if (!query) return Promise.resolve(null);
  const key = (userConfig && userConfig.tmdbApiKey) ? userConfig.tmdbApiKey : TMDB_SEARCH_KEY;
  return searchMulti(query, key, HEADERS).then(function (rows: any[]) {
    let candidates: any[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      const kind = String(row.media_type || (row.title ? 'movie' : (row.name ? 'tv' : '')));
      if (kind === type && row.id) candidates.push(row);
    }
    if (!candidates.length) candidates = rows;
    const pick = pickByTitle(candidates, query, function (row: any) {
      return row ? String(row.title || row.name || '') : '';
    });
    if (!pick || !pick.id) return null;
    const id = String(pick.id);
    const basic: CineMedia = {
      id: id,
      tmdbId: id,
      title: String(pick.title || pick.name || query),
      year: String(pick.release_date || pick.first_air_date || '').slice(0, 4) || null,
      overview: pick.overview ? String(pick.overview) : '',
      rating: pick.vote_average != null ? Number(pick.vote_average) : null,
      genres: [],
      imdbId: null,
      runtime: null,
      cast: [],
      kind: type
    };
    return details(id, type, userConfig).then(function (info: Media | null) {
      if (!info) return basic;
      if (info.title) basic.title = info.title;
      if (info.year) basic.year = info.year;
      if (info.imdbId) basic.imdbId = info.imdbId;
      if (info.overview) basic.overview = info.overview;
      if (info.rating) basic.rating = info.rating;
      if (typeof info.runtime === 'number') basic.runtime = info.runtime;
      if (info.genres && info.genres.length) basic.genres = info.genres;
      if (info.cast && info.cast.length) basic.cast = info.cast;
      return basic;
    });
  }).catch(function () { return null; });
}

// CineBros-specific metadata hook. /vod only exposes ready/url today, so the
// technical fields are mapped for any future response that documents them.
// Cast, genres and rating stay in title/description, never in the stream name.
export function enrichMetadata(configArg: ProviderConfig, stream: Stream, source: any): Stream {
  if (!source) return stream;
  const updated = Object.assign({}, stream) as Stream;
  const label = source.server || source.provider || source.label;
  if (label) updated.server = String(label);
  if (source.quality || source.resolution || source.height) {
    updated.quality = normalizeQuality(String(source.quality || source.resolution || source.height));
  }
  if (source.audioLanguages || source.audio || source.lang) {
    const raw = source.audioLanguages || source.audio || source.lang;
    updated.audioLanguages = Array.isArray(raw) ? raw : [String(raw)];
  }
  if (source.subtitleLanguages || source.subtitles || source.captions) {
    const raw = source.subtitleLanguages || source.subtitles || source.captions;
    if (Array.isArray(raw) && raw.length && typeof raw[0] === 'string') updated.subtitleLanguages = raw;
  }
  if (source.size || source.filesize) updated.size = String(source.size || source.filesize);
  if (source.codec) updated.codec = String(source.codec);
  if (source.bitrate) updated.bitrate = String(source.bitrate);
  if (Number(source.latencyMs) > 0) updated.latency = Math.round(Number(source.latencyMs)) + 'ms';
  if (source.expiresIn) updated.expiresIn = String(source.expiresIn);
  updated.name = formatName(configArg, updated);
  return updated;
}

function vodUrl(media: Media, isMovie: boolean, season: number, episode: number): string {
  const params = 'tmdb=' + encodeURIComponent(String(media.tmdbId || media.id)) +
    '&type=' + (isMovie ? 'movie' : 'tv') +
    (isMovie ? '' : '&season=' + encodeURIComponent(String(parseInt(String(season), 10) || 1)) +
      '&episode=' + encodeURIComponent(String(parseInt(String(episode), 10) || 1)));
  return LIBRARY + '/vod?' + params;
}

// Accept only the worker's own /stream/ URL or an explicit .m3u8 URL: an
// embed/player page must never be treated as playable media.
function isDirectMedia(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (url.indexOf(LIBRARY + '/stream/') === 0) return true;
  return /\.m3u8(?:[?#]|$)/i.test(url);
}

export function getPlayableStreams(
  media: Media,
  mediaType: string,
  season: number,
  episode: number
): Promise<Stream[]> {
  if (!media || !media.id) return Promise.resolve([]);
  const isMovie = wantedType(String(media.kind || mediaType)) === 'movie';
  return requestJson(vodUrl(media, isMovie, season, episode), {}, HEADERS).then(function (payload: any) {
    if (!payload || payload.ready !== true || typeof payload.url !== 'string') return [];
    const url = payload.url;
    if (!isDirectMedia(url)) return [];
    // The observed master playlist contains a 1080p variant among others; use
    // that observed quality as the label instead of inventing a resolution.
    const source = {
      url: url,
      server: 'Medialink',
      quality: payload.quality || payload.resolution || '1080p',
      audio: payload.audio,
      subtitles: payload.subtitles,
      size: payload.size || payload.filesize,
      codec: payload.codec,
      bitrate: payload.bitrate,
      expiresIn: payload.expiresIn
    };
    const stream = makeStream(config, url, String(source.quality), 'Medialink', STREAM_HEADERS, media);
    // /stream/<id>/<token> has no .m3u8 extension but serves an HLS manifest.
    stream.format = 'm3u8';
    stream.type = 'm3u8';
    return [enrichMetadata(config, applySourceInfo(config, stream, source), source)];
  }).catch(function () { return []; });
}

export function getStreams(
  tmdbId: string,
  mediaType: string,
  season: number,
  episode: number,
  userConfig?: any
): Promise<Stream[]> {
  return resolveTitle(String(tmdbId || ''), mediaType, keys(userConfig), HEADERS)
    .then(function (title: string) {
      if (!title) throw new Error('title unavailable');
      return findMedia(title, mediaType, userConfig).then(function (media: Media | null) {
        if (!media) throw new Error('media not found: ' + title);
        return getPlayableStreams(media, mediaType, season, episode);
      });
    })
    .then(function (streams: Stream[]) { return preflightStreams(streams, config); })
    .then(function (streams: Stream[]) {
      const result: Stream[] = [];
      for (let i = 0; i < streams.length; i++) {
        const stream = streams[i];
        if (!stream || !stream.url || !/^https?:\/\//.test(stream.url)) continue;
        if (/\/embed\//i.test(stream.url)) continue;
        result.push(stream);
      }
      console.log('[' + config.id + '] ' + result.length + ' stream(s)');
      return result;
    })
    .catch(function (err: any) {
      console.log('[' + config.id + '] ' + (err && err.message ? err.message : String(err)));
      return [];
    });
}

const api: ProviderModule = {
  getStreams: getStreams,
  config: config,
  enrichMetadata: enrichMetadata
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') (globalThis as any).getStreams = getStreams;
if (typeof global !== 'undefined') (global as any).getStreams = getStreams;
